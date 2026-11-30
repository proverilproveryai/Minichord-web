const [major, minor] = process.versions.node.split('.').map(Number);

if (!(major >= 24 || (major === 22 && minor >= 18))) {
  console.error(`Minichord Web requires Node.js 22.18+ in the 22.x line or Node.js 24+. Detected ${process.version}. Run "nvm install 24" and "nvm use 24", then run "npm ci".`);
  process.exitCode = 1;
}
