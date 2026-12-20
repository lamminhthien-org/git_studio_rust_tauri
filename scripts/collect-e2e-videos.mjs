import fs from 'node:fs';
import path from 'node:path';

const resultsDir = path.resolve(process.cwd(), 'e2e-results');
const outDir = path.resolve(process.cwd(), 'e2e-videos');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(resultsDir)) {
  console.log('No e2e-results directory found.');
  process.exit(0);
}

let count = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile() && entry.name.endsWith('.webm')) {
      const parentName = path.basename(path.dirname(full)).replace(/[^a-zA-Z0-9._-]+/g, '_');
      const dest = path.join(outDir, `${parentName}.webm`);
      fs.copyFileSync(full, dest);
      count += 1;
      console.log(`Collected video: ${dest}`);
    }
  }
}

walk(resultsDir);
console.log(`Total .webm videos collected: ${count}`);
if (count === 0) {
  console.error('Error: No .webm videos were generated!');
  process.exit(1);
}
