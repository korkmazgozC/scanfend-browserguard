"""Fail CI on CodeQL error/warning results that are not listed in accepted-findings.tsv."""
import glob
import json
import sys
from pathlib import Path

accepted = set()
for line in Path(__file__).with_name('accepted-findings.tsv').read_text(encoding='utf-8').splitlines():
    if line.strip() and not line.startswith('#'):
        rule, path, reason = line.split('\t')
        assert reason.strip(), f'missing reason for {rule} {path}'
        accepted.add((rule, path))

blocking = 0
for sarif in glob.glob(sys.argv[1] + '/*.sarif'):
    for run in json.load(open(sarif, encoding='utf-8'))['runs']:
        rules = {r['id']: r for r in run['tool']['driver'].get('rules', [])}
        for res in run.get('results', []):
            rule_id = res.get('ruleId')
            level = res.get('level') or rules.get(rule_id, {}).get('defaultConfiguration', {}).get('level', 'warning')
            loc = res['locations'][0]['physicalLocation']
            path = loc['artifactLocation']['uri']
            ok = (rule_id, path) in accepted
            tag = 'accepted' if ok else level
            print(f"{tag}: {rule_id} {path}:{loc.get('region', {}).get('startLine')} {res['message']['text'][:160]}")
            blocking += level in ('error', 'warning') and not ok
print(f'{blocking} blocking CodeQL finding(s)')
sys.exit(1 if blocking else 0)
