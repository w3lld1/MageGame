// Makes a Claude Code session use the repo's skills instead of only knowing about
// them (.claude/plans/skill-gate.plan.md). .claude/pipeline/RULES.md names the skills for each
// step, but a skill's text reaches Claude only when the session calls it with the
// Skill tool, and sessions did not.
//
//   node scripts/ci/skill-gate.mjs
//       PreToolUse hook on Edit|Write|MultiEdit (.claude/settings.json). Before a
//       code file is changed, the session log (`transcript_path` in the hook input)
//       must show `ponytail` and a process skill (PROCESS); else exit 2, which
//       blocks the edit and tells Claude what to call. A subagent's hook input
//       carries the main session's log plus `agent_id`; its own calls are in
//       <session>/subagents/agent-<id>.jsonl beside it, and both count. No log to
//       read: exit 0. Edits made through Bash (sed, heredocs) are not gated.
//   node scripts/ci/skill-gate.mjs --session-start
//       SessionStart hook: prints the reminder below into the session's context.
//
// sessionUse() is shared with pr-process-check.mjs, which checks the reviewers ran.
// Tests: server/src/__tests__/skillGate.test.ts.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * This repo's pipeline settings, `.claude/pipeline.json` beside `scripts/ci/` (the pipeline kit installs both):
 * `codeFile` (which edits this gate checks), `reviewers`, `test` and `prePushSteps` (pr-process-check.mjs), with the
 * patterns compiled; `stacks` names the kit groups the kit's install.mjs adds. No file and no `.claude/agents/`: the
 * defaults any project has. A file that does not parse or does not fit the shape below leaves `pipelineError` set:
 * CI fails on it, and both hooks block what they guard, so a typo cannot quietly drop a reviewer or switch the gate off.
 */
function loadPipeline(file) {
  if (!existsSync(file)) {
    // The kit seeds the file with the agents: agents without it means it was deleted, which would drop every stack reviewer.
    if (existsSync(join(dirname(file), 'agents'))) throw new Error('файла нет, а .claude/agents/ есть: верни его или поставь набор заново');
    return {};
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const only = (obj, keys, at) => {
    const extra = Object.keys(obj).find((key) => !keys.includes(key));
    if (extra) throw new Error(`${at}неизвестное поле «${extra}» (есть: ${keys.join(', ')})`);
  };
  const re = (at, source, flags = '') => {
    if (typeof source !== 'string' || !source) throw new Error(`${at}: нужна непустая строка с регуляркой`);
    // `g`/`y` make .test() remember lastIndex between calls and skip matches.
    if (/[gy]/.test(flags)) throw new Error(`${at}: флаги g и y не подходят`);
    try {
      return new RegExp(source, flags);
    } catch (err) {
      throw new Error(`${at}: ${err.message}`);
    }
  };
  only(config, ['$comment', 'stacks', 'codeFile', 'test', 'prePushSteps', 'reviewers'], '');
  const steps = config.prePushSteps ?? 9;
  if (!Number.isInteger(steps) || steps < 1) throw new Error('prePushSteps: нужно целое число от 1');
  if (!Array.isArray(config.reviewers ?? [])) throw new Error('reviewers: нужен массив');
  const reviewers = (config.reviewers ?? []).map((r, i) => {
    const at = `reviewers[${i}]`;
    only(r, ['name', 'about', 'paths', 'deleted', 'lines'], `${at}: `);
    if (typeof r.name !== 'string' || !r.name) throw new Error(`${at}.name: нужно имя ревьюера`);
    if (r.paths === undefined && r.lines === undefined) throw new Error(`${at}: нужно paths или lines`);
    return {
      name: r.name,
      deleted: r.deleted === true,
      paths: r.paths === undefined ? null : re(`${at}.paths`, r.paths),
      lines: r.lines && { files: re(`${at}.lines.files`, r.lines.files), match: re(`${at}.lines.match`, r.lines.match, r.lines.flags) },
    };
  });
  return {
    codeFile: config.codeFile === undefined ? undefined : re('codeFile', config.codeFile),
    test: config.test === undefined ? undefined : re('test', config.test),
    prePushSteps: steps,
    reviewers,
  };
}

const PIPELINE_FILE = fileURLToPath(new URL('../../.claude/pipeline.json', import.meta.url));
export const { pipeline, pipelineError } = (() => {
  try {
    return { pipeline: loadPipeline(PIPELINE_FILE), pipelineError: null };
  } catch (err) {
    return { pipeline: {}, pipelineError: `${PIPELINE_FILE}: ${err.message}` };
  }
})();

const PROCESS = ['tdd-workflow', 'orch-fix-defect', 'build-fix'];
const CODE_FILE = pipeline.codeFile ?? /^(?!\.\.\/)(.+\/)?[^/]+\.([mc]?[jt]sx?|prisma|sql|sh)$/;

export const REMINDER = `Навыки этого репозитория вызывай инструментом Skill, а не по памяти из .claude/pipeline/RULES.md:
- перед первой правкой кода, и до запуска агента, который будет править код: Skill ponytail (args: full) и навык процесса: tdd-workflow (фича), orch-fix-defect (баг) или build-fix (сломанная сборка); новую фичу сначала планируй через Skill ecc-plan или feature-dev;
- ревью: Skill ponytail-review или агент code-reviewer, плюс ревьюеры стека из .claude/pipeline.json (RULES.md, Lifecycle, шаг 4), каждый отдельным агентом с его subagent_type;
- узкая тема: профильный навык (e2e-testing, database-migrations, prisma-patterns, react-testing).
Хук skill-gate не даст править код без ponytail и навыка процесса; хук перед созданием PR проверит по журналу сессии, что ревьюеры запускались.`;

/**
 * Skills (Skill tool calls and slash commands a person typed) and agent types
 * (Agent/Task calls) in a session log; null when the log cannot be read.
 */
export function sessionUse(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  const skills = new Set();
  const agents = new Set();
  const short = (name) => String(name).replace(/^\//, '').split(':').pop();
  for (const line of text.split('\n')) {
    if (!/"(Skill|Agent|Task)"|<command-name>/.test(line)) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    // A slash command the person typed; the same text inside a tool result (a file read) does not count.
    const typed = entry?.type === 'user' ? (typeof content === 'string' ? [content] : []) : [];
    if (Array.isArray(content) && entry.type === 'user') typed.push(...content.filter((p) => p?.type === 'text').map((p) => String(p.text)));
    for (const text of typed) for (const m of text.matchAll(/<command-name>\/?([\w:-]+)<\/command-name>/g)) skills.add(short(m[1]));
    if (!Array.isArray(content) || entry.type !== 'assistant') continue;
    for (const part of content) {
      if (part?.type !== 'tool_use') continue;
      if (part.name === 'Skill' && part.input?.skill) skills.add(short(part.input.skill));
      if ((part.name === 'Agent' || part.name === 'Task') && part.input?.subagent_type) agents.add(short(part.input.subagent_type));
    }
  }
  return { skills, agents };
}

/** `path` with symlinks resolved; a path not written yet resolves through its nearest existing folder. */
function real(path) {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

/** Why this tool call must wait, or null when it may run. */
export function gate(call) {
  const file = call?.tool_input?.file_path;
  if (typeof file !== 'string' || !call.transcript_path) return null;
  // The project root, not the shell's cwd: `cd server` must not move code out of the gate.
  const root = real(process.env.CLAUDE_PROJECT_DIR || call.cwd || process.cwd());
  const path = relative(root, real(isAbsolute(file) ? file : resolve(call.cwd || root, file))).split('\\').join('/');
  if (!CODE_FILE.test(path)) return null;
  if (pipelineError) return `Правка кода ${path} ждёт исправления настроек пайплайна (scripts/ci/skill-gate.mjs): ${pipelineError}. Исправь файл и повтори правку.`;
  const used = sessionUse(call.transcript_path);
  if (!used) return null;
  if (call.agent_id) {
    const own = sessionUse(join(call.transcript_path.replace(/\.jsonl$/, ''), 'subagents', `agent-${call.agent_id}.jsonl`));
    for (const skill of own?.skills ?? []) used.skills.add(skill);
  }
  const missing = [];
  if (!used.skills.has('ponytail')) missing.push('Skill ponytail (args: full)');
  if (!PROCESS.some((s) => used.skills.has(s))) missing.push(`навык процесса: Skill ${PROCESS.join(', или Skill ')}`);
  if (missing.length === 0) return null;
  return `Правка кода ${path} ждёт навыков (scripts/ci/skill-gate.mjs, .claude/pipeline/RULES.md, Lifecycle): в этой сессии не вызваны ${missing.join('; ')}. Вызови их и следуй им, затем повтори правку.${call.agent_id ? ' Если у тебя (агента) нет инструмента Skill, верни задачу главной сессии: она вызывает навыки до запуска агента.' : ''}`;
}

async function main() {
  let call;
  try {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    call = JSON.parse(text);
  } catch {
    call = null; // not a tool call we can read: never block unrelated work
  }
  if (process.argv.includes('--session-start')) {
    console.log(REMINDER);
    if (pipelineError) console.log(`skill-gate: настройки пайплайна не читаются, правки кода заблокированы до исправления: ${pipelineError}`);
    // The gate fails open without a log; say so where Claude and a reader of the session see it.
    if (!call?.transcript_path) {
      console.log('skill-gate: журнал сессии недоступен, проверки навыков и ревьюеров по журналу выключены; вызывай навыки сам.');
    }
    return 0;
  }
  if (!call) return 0;
  const why = gate(call);
  if (!why) return 0;
  process.stderr.write(`${why}\n`);
  return 2;
}

const self = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === self) process.exitCode = await main();
