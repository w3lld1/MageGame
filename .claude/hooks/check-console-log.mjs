// PostToolUse hook on Edit|Write|MultiEdit (.claude/settings.json): warns Claude when
// an edit adds a console.log to app code. Adapted from ECC's
// scripts/hooks/check-console-log.js (https://github.com/affaan-m/ecc, MIT,
// .claude/ECC-LICENSE), which runs on Stop over every modified file: here it compares
// each replacement's console.log count before and after, so a file that already
// logs on purpose stays quiet, and exit 2 shows the warning to Claude (the edit has
// already happened). Same exclusions as ECC: tests, configs and scripts/. Owner's
// decision: issue #436. Tests: server/src/__tests__/skillGate.test.ts.
import { relative, resolve } from 'node:path';

const EXCLUDED = [/\.(test|spec)\.[jt]sx?$/, /\.config\.[jt]s$/, /(^|\/)scripts\//, /__tests__\//, /__mocks__\//];
const count = (text) => String(text ?? '').split('console.log').length - 1;

let call;
try {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  call = JSON.parse(text);
} catch {
  process.exit(0);
}
const input = call?.tool_input ?? {};
const root = process.env.CLAUDE_PROJECT_DIR || call?.cwd || process.cwd();
const file = relative(root, resolve(root, String(input.file_path ?? ''))).split('\\').join('/');
const edits = Array.isArray(input.edits) ? input.edits : [input];
// Write has no old text in its input; PostToolUse carries the overwritten file in tool_response.originalFile.
const old = (e) => e?.old_string ?? (typeof call?.tool_response?.originalFile === 'string' ? call.tool_response.originalFile : '');
const added = edits.some((e) => count(e?.new_string ?? e?.content) > count(old(e)));
if (/\.[jt]sx?$/.test(file) && !EXCLUDED.some((re) => re.test(file)) && added) {
  process.stderr.write(`console.log добавлен в ${file}: убери отладочный вывод до коммита (в сервере есть логгер).\n`);
  process.exit(2);
}
