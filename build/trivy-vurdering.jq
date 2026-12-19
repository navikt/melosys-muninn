# Evaluates a trivy JSON report against build/trivy-unntak.json.
#
#   jq -c --arg today YYYY-MM-DD --slurpfile unntak build/trivy-unntak.json \
#     -f build/trivy-vurdering.jq report.json
#
# Output: {problems: [..], accepted: [..], blocked: [..], blocking: N}. Any
# problem means the list is malformed and the deploy stops (blocking is then
# null). `blocked` has one line per blocking finding; trivy-vakt.yml reads it.
# A finding blocks when it is Critical, or High with a fixed version. Only such a High is
# exempt, when an entry whose `until` is on or after $today names both its CVE
# and its package; a Critical always blocks. Runs on jq 1.7 and later.

def is_date:
  type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
  and ((try (strptime("%Y-%m-%d") | mktime | strftime("%Y-%m-%d")) catch null) == .);
def epoch: strptime("%Y-%m-%d") | mktime;
def filled: type == "string" and (gsub("\\s"; "") | length > 0);

def entry_problems($i; $today):
  . as $e
  | "entry \($i)" as $at
  | if type != "object" then ["\($at) is not an object"]
    else
      ($at + (if ($e.cve | filled) then " (\($e.cve))" else "" end)) as $at
      | [ (if ($e.cve | filled) then empty else "\($at) has no cve id" end),
          (if ($e.packages | type == "array" and length > 0 and all(.[]; filled)) then empty
           else "\($at) needs a non-empty list of package names" end),
          (if ($e.reason | filled) then empty else "\($at) has no reason" end),
          (if ($e.until | is_date | not) then "\($at): until \($e.until | tojson) is not a YYYY-MM-DD date"
           elif ($today | is_date) and (($e.until | epoch) - ($today | epoch) > 60 * 86400)
           then "\($at): until \($e.until) is more than 60 days after \($today)"
           else empty end)
        ]
    end;

( if ($unntak | length) != 1 or ($unntak[0] | type) != "array"
  then ["the list must be one JSON array of entries"]
  else [$unntak[0] | to_entries[] | .key as $i | .value | entry_problems($i; $today)[]]
  end
  + (if $today | is_date then [] else ["today \($today | tojson) is not a YYYY-MM-DD date"] end)
) as $problems
| if ($problems | length) > 0 then {problems: $problems, accepted: [], blocked: [], blocking: null}
  else
    [$unntak[0][] | select(.until >= $today)] as $live
    | [ .Results[]?.Vulnerabilities[]?
        | select(.Severity == "CRITICAL" or (.Severity == "HIGH" and (.FixedVersion // "") != ""))
        | . as $f
        | {f: $f,
           entry: (if $f.Severity == "HIGH"
                   then (first($live[] | select(.cve == $f.VulnerabilityID and any(.packages[]; . == $f.PkgName))) // null)
                   else null end)}
      ] as $found
    | { problems: [],
        accepted: [$found[] | select(.entry != null)
                   | "accepted until \(.entry.until): \(.f.Severity) \(.f.PkgName) \(.f.InstalledVersion) \(.f.VulnerabilityID) fixed in \(.f.FixedVersion)"],
        blocked: [$found[] | select(.entry == null)
                  | "\(.f.Severity) \(.f.PkgName) \(.f.InstalledVersion) \(.f.VulnerabilityID) \(if (.f.FixedVersion // "") == "" then "no fix" else "fixed in \(.f.FixedVersion)" end)"],
        blocking: [$found[] | select(.entry == null)] | length }
  end
