import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EN = ROOT / 'apps/browser/src/shared/locales/en.ts'
ZH = ROOT / 'apps/browser/src/shared/locales/zh.ts'
SEP = '|||'
EMAIL = 'yalqen-zh-gha@example.com'

lines = EN.read_text(encoding='utf-8').splitlines()
items = []
for line in lines:
    match = re.match(r"^  '([^']+)':\s*(.*)$", line)
    if not match:
        continue
    key, rest = match.group(1), match.group(2).strip()
    if not rest:
        continue
    quote = rest[0]
    if quote not in ("'", '"'):
        continue
    end = rest.find(quote, 1)
    if end == -1:
        continue
    items.append((key, rest[1:end]))

chunks = []
batch = []
size = 0
for key, value in items:
    cost = len(value) + len(SEP)
    if batch and size + cost > 470:
        chunks.append(batch)
        batch, size = [], 0
    batch.append((key, value))
    size += cost
if batch:
    chunks.append(batch)

TERMS = [
    (r'实时文件夹', '动态文件夹'),
    (r'即时文件夹', '动态文件夹'),
    (r'命令吧', '命令栏'),
    (r'快速窥视', '快速预览'),
]

def translate(query: str) -> str:
    url = 'https://api.mymemory.translated.net/get?' + urllib.parse.urlencode(
        {'q': query, 'langpair': 'en|zh-CN', 'de': EMAIL}
    )
    for attempt in range(8):
        try:
            with urllib.request.urlopen(url, timeout=45) as response:
                data = json.load(response)
            if data.get('responseStatus') == 200:
                return data['responseData']['translatedText']
            raise RuntimeError(str(data.get('responseStatus')))
        except Exception:
            time.sleep(5 * (attempt + 1))
    raise RuntimeError('translation failed for chunk')

result = {}
for index, chunk in enumerate(chunks):
    query = SEP.join(value for _, value in chunk)
    translated = translate(query)
    parts = translated.split(SEP)
    if len(parts) != len(chunk):
        raise RuntimeError(f'chunk {index}: expected {len(chunk)} parts, got {len(parts)}')
    for (key, _), value in zip(chunk, parts):
        result[key] = value.strip()
    print(f'chunk {index + 1}/{len(chunks)}', flush=True)
    time.sleep(0.5)

def placeholders(value: str) -> list[str]:
    return re.findall(r'\{\w+\}', value)

out = ['export const zh = {']
issues = []
for key, english in items:
    chinese = result[key]
    for pattern, replacement in TERMS:
        chinese = re.sub(pattern, replacement, chinese)
    wanted, found = placeholders(english), placeholders(chinese)
    if wanted != found:
        issues.append((key, wanted, found))
        if len(found) == len(wanted):
            iterator = iter(wanted)
            chinese = re.sub(r'\{\w+\}', lambda _: next(iterator), chinese)
        else:
            chinese = re.sub(r'\{\w+\}', '', chinese).strip() + ' ' + ' '.join(wanted)
    out.append('  ' + json.dumps(key, ensure_ascii=False) + ': ' + json.dumps(chinese, ensure_ascii=False) + ',')
out += ['};', '']
ZH.write_text('\n'.join(out), encoding='utf-8')
print('wrote', ZH, 'entries', len(items), 'placeholder issues', len(issues), flush=True)
