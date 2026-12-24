"""Write local secrets only once, without ever printing credentials."""
from pathlib import Path
from secrets import token_hex
import os
root = Path(__file__).resolve().parents[1]
template = (root / '.env.example').read_text()
for key in ['MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD']:
    template = template.replace(key+'=\n', key+'='+token_hex(24)+'\n')
try:
    fd=os.open(root/'.env', os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
except FileExistsError:
    print('保留現有 .env')
else:
    with os.fdopen(fd,'w') as out:
        out.write(template)
