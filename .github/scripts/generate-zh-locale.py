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
ENDPOINT = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t'

lines = EN.read_text(encoding='utf-8').splitlines()
items = []
index = 0
while index < len(lines):
    match = re.match(r"^  '([^']+)':\s*(.*)$", lines[index])
    if not match:
        index += 1
        continue
    key, rest = match.group(1), match.group(2).strip()
    if not rest:
        index += 1
        rest = lines[index].strip()
    quote = rest[0] if rest else ''
    if quote not in ("'", '"'):
        index += 1
        continue
    end = rest.find(quote, 1)
    if end == -1:
        index += 1
        continue
    items.append((key, rest[1:end]))
    index += 1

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
    body = urllib.parse.urlencode({'q': query}).encode('utf-8')
    request = urllib.request.Request(
        ENDPOINT,
        data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'},
    )
    for attempt in range(8):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                data = json.load(response)
            return ''.join(segment[0] for segment in data[0] if isinstance(segment, list) and segment)
        except Exception as error:
            print('translate retry', attempt, repr(error), flush=True)
            time.sleep(3 * (attempt + 1))
    raise RuntimeError('translation failed for chunk')

result = {}
for index, chunk in enumerate(chunks):
    query = SEP.join(value for _, value in chunk)
    translated = translate(query)
    parts = translated.split(SEP)
    if len(parts) != len(chunk):
        print(f'chunk {index}: fallback to single strings', flush=True)
        for key, value in chunk:
            result[key] = translate(value).strip()
    else:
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
