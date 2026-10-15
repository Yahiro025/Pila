import { readFileSync, existsSync } from 'node:fs';

const FILE = 'components/host/host.css';

function main() {
  if (!existsSync(FILE)) {
    console.log('check-host-fonts: no host.css yet, ok');
    process.exit(0);
  }
  const text = readFileSync(FILE, 'utf8');
  const failures = [];
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    const n = i + 1;
    // font-size declarations
    const fs = ln.match(/font-size\s*:\s*([^;}]+)/);
    if (fs) {
      const v = fs[1].trim();
      const m = v.match(/^(\d+(\.\d+)?)(px|rem)$/);
      if (!m) {
        failures.push(`${FILE}:${n} font-size not plain px/rem >= 18px: ${v}`);
      } else {
        const num = parseFloat(m[1]);
        const px = m[3] === 'rem' ? num * 16 : num;
        if (px < 18) failures.push(`${FILE}:${n} font-size < 18px: ${v}`);
      }
    }
    // font shorthand: look for a size token
    const fh = ln.match(/(^|[{\s;])font\s*:\s*([^;}]+)/);
    if (fh) {
      const v = fh[2].trim();
      if (/clamp\s*\(|var\s*\(|\bem\b|%|\bvw\b|\bvh\b/.test(v)) {
        failures.push(`${FILE}:${n} font shorthand uses forbidden unit: ${v}`);
      } else {
        const m = v.match(/(\d+(\.\d+)?)(px|rem)/);
        if (!m) {
          failures.push(`${FILE}:${n} font shorthand has no px/rem size: ${v}`);
        } else {
          const num = parseFloat(m[1]);
          const px = m[3] === 'rem' ? num * 16 : num;
          if (px < 18) failures.push(`${FILE}:${n} font shorthand < 18px: ${v}`);
        }
      }
    }
  });
  if (failures.length > 0) {
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log('host fonts ok');
}

main();
