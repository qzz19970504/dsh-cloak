"""Emit a deterministic ZIP of an allowlisted release staging tree."""
import io
from pathlib import Path
import re
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


shared = r'README\.md|CHANGELOG\.md|package\.json'
mcp = r'dist/index\.js|licenses/(?:THIRD-PARTY\.txt|(?:@[\w.-]+/)?[\w.-]+/LICENSE)'
dsh = (
    r'client\.js|icon\.svg|cordis\.patch\.yml|locale/(?:en|zh)\.json|'
    r'dsh/(?:host|bridge)\.js|dist/(?:files|cloak|output|runner)\.js|'
    r'vendor/zod/(?:LICENSE|v4/(?:(?:classic|core|locales)/)?[\w.-]+\.js)'
)
folder = Path(sys.argv[1]).resolve(strict=True)
allowed = re.compile(shared + '|' + (mcp if folder.name.startswith('cloak-mcp-') else dsh))
buffer = io.BytesIO()
with ZipFile(buffer, 'w') as archive:
    for path in sorted(folder.rglob('*'), key=lambda item: item.as_posix()):
        name = path.relative_to(folder).as_posix()
        if path.is_symlink() or path.resolve() != path:
            raise ValueError('Linked release input')
        if path.is_dir():
            continue
        if not allowed.fullmatch(name):
            raise ValueError(f'Unexpected release file: {name}')
        info = ZipInfo(f'{folder.name}/{name}', (1980, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (0o100755 if name == 'dist/index.js' else 0o100644) << 16
        data = path.read_bytes().replace(b'\r\n', b'\n')
        if re.search(rb'(?i)[a-z]:[\\/]+Users[\\/]|/(?:Users|home)/[^\s/]+/', data):
            raise ValueError(f'Personal path in {name}')
        archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
sys.stdout.buffer.write(buffer.getvalue())
