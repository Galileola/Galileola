// One JSON line per log entry ({ timestamp, level, message }): Hostinger's runtime log viewer only shows lines in
// this shape, so plain console output (including crashes) would be invisible there.
function write(level, parts) {
  const message = parts.map((p) => (p instanceof Error ? p.stack || p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  (level === 'ERROR' || level === 'WARN' ? process.stderr : process.stdout).write(JSON.stringify({ timestamp: new Date().toISOString(), level, message }) + '\n');
}
module.exports = {
  info: (...p) => write('INFO', p),
  warn: (...p) => write('WARN', p),
  error: (...p) => write('ERROR', p),
};
