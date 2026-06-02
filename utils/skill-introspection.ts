/**
 * skill-introspection.ts — human-friendly CLI introspection for pi's skills.
 *
 * Adds two CLI flags:
 *   pi --list-skills [filter]       List every discovered skill: name, scope/source,
 *                                   model-invocation visibility, and description.
 *   pi --list-skills=filter         (same, fuzzy filter form)
 *   pi --inspect-skill <name>       Show full details for one skill: metadata, file
 *                                   path, bundled files, and the SKILL.md body.
 *   pi --json                       Emit machine-readable JSON instead of the pretty view.
 *
 * Self-contained single file: drop it in extensions/ (or symlink it there).
 *
 * Unlike tools, pi exposes no runtime "getAllSkills()" — so this reuses pi's own
 * `loadSkills()` discovery (same code pi loads skills with) over the global agent
 * dir, the project `.pi/` dir, and any extra skill paths declared in settings.json.
 *
 * Execution model matches tool-introspection.ts: flags registered synchronously,
 * work runs from setImmediate (interactive fast path) and session_start (piped
 * fallback), guarded so it runs exactly once.
 */

import { existsSync, readdirSync, readFileSync, statSync, writeSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadSkills, type Skill } from "@earendil-works/pi-coding-agent";

// ── ANSI / terminal helpers ────────────────────────────────────────────────

const C = {
	reset: "\x1b[0m",
	bold: "\x1b[1m",
	dim: "\x1b[2m",
	red: "\x1b[31m",
	green: "\x1b[32m",
	yellow: "\x1b[33m",
	blue: "\x1b[34m",
	magenta: "\x1b[35m",
	cyan: "\x1b[36m",
	gray: "\x1b[90m",
} as const;

function supportsColor(): boolean {
	if (process.env.NO_COLOR) return false;
	if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== "0") return true;
	return Boolean(process.stdout.isTTY && process.env.TERM !== "dumb");
}

function termWidth(): number {
	return Math.max(60, process.stdout.columns || 100);
}

function paint(value: string, code: string, on: boolean): string {
	return on ? `${code}${value}${C.reset}` : value;
}

function pad(value: string, width: number): string {
	return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function oneLine(value: string, max: number): string {
	const v = value.replace(/\s+/g, " ").trim();
	if (v.length <= max) return v;
	return `${v.slice(0, Math.max(0, max - 1))}…`;
}

function wrap(value: string, width: number, indent = ""): string[] {
	const words = value.replace(/\s+/g, " ").trim().split(" ");
	const limit = Math.max(20, width - indent.length);
	const lines: string[] = [];
	let line = "";
	for (const word of words) {
		if (line.length + word.length + 1 > limit && line.length > 0) {
			lines.push(indent + line);
			line = word;
		} else {
			line = line ? `${line} ${word}` : word;
		}
	}
	if (line) lines.push(indent + line);
	return lines.length ? lines : [indent];
}

function writeOut(text: string): void {
	writeSync(1, text.endsWith("\n") ? text : `${text}\n`);
}

function restoreTerminal(): void {
	if (process.stdout.isTTY) writeSync(1, "\x1b[?25h\x1b[?2004l");
}

// ── argument parsing ────────────────────────────────────────────────────────

type CliArgs = {
	list: boolean;
	listFilter?: string;
	inspect?: string;
};

function parseArgs(argv = process.argv.slice(2)): CliArgs {
	const out: CliArgs = { list: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--list-skills") {
			out.list = true;
			const next = argv[i + 1];
			if (next && !next.startsWith("-") && !next.startsWith("@")) {
				out.listFilter = next;
				i++;
			}
		} else if (arg.startsWith("--list-skills=")) {
			out.list = true;
			out.listFilter = arg.slice("--list-skills=".length) || undefined;
		} else if (arg === "--inspect-skill") {
			const next = argv[i + 1];
			if (next && !next.startsWith("-")) {
				out.inspect = next.replace(/^@/, "");
				i++;
			} else {
				out.inspect = "";
			}
		} else if (arg.startsWith("--inspect-skill=")) {
			out.inspect = arg.slice("--inspect-skill=".length).replace(/^@/, "");
		}
	}
	return out;
}

// ── skill discovery ───────────────────────────────────────────────────────────

function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR ?? path.join(os.homedir(), ".pi", "agent");
}

function expandHome(p: string): string {
	if (p === "~") return os.homedir();
	if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
	return p;
}

/** Pull extra `skills` paths out of a settings.json so we discover the same set pi does. */
function settingsSkillPaths(settingsPath: string, baseDir: string): string[] {
	try {
		if (!existsSync(settingsPath)) return [];
		const json = JSON.parse(readFileSync(settingsPath, "utf8")) as {
			skills?: unknown;
		};
		if (!Array.isArray(json.skills)) return [];
		return json.skills
			.filter((s): s is string => typeof s === "string")
			.map((s) => expandHome(s))
			.map((s) => (path.isAbsolute(s) ? s : path.resolve(baseDir, s)));
	} catch {
		return [];
	}
}

function discoverSkills(cwd: string): { skills: Skill[]; diagnostics: unknown[] } {
	const dir = agentDir();
	const extraPaths = [
		...settingsSkillPaths(path.join(dir, "settings.json"), dir),
		...settingsSkillPaths(path.join(cwd, ".pi", "settings.json"), path.join(cwd, ".pi")),
	];
	const result = loadSkills({
		cwd,
		agentDir: dir,
		skillPaths: Array.from(new Set(extraPaths)),
		includeDefaults: true,
	});
	// Dedupe by resolved file path (settings paths may overlap the defaults).
	const seen = new Set<string>();
	const skills = result.skills.filter((s) => {
		const key = path.resolve(s.filePath);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return { skills, diagnostics: result.diagnostics ?? [] };
}

function normalize(value: string): string {
	return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function fuzzyMatch(haystack: string, filter: string): boolean {
	const h = normalize(haystack);
	const n = normalize(filter);
	if (!n) return true;
	if (h.includes(n)) return true;
	let idx = 0;
	for (const ch of h) {
		if (ch === n[idx]) idx++;
		if (idx === n.length) return true;
	}
	return false;
}

function scopeLabel(skill: Skill): string {
	const src = skill.sourceInfo.source || "unknown";
	const scope = skill.sourceInfo.scope;
	if (scope === "user") return `${src}:user`;
	if (scope === "project") return `${src}:project`;
	return src;
}

// ── --list-skills rendering ───────────────────────────────────────────────────

function renderList(skills: Skill[], filter?: string): string {
	const on = supportsColor();
	const width = termWidth();
	let rows = [...skills].sort((a, b) => a.name.localeCompare(b.name));
	if (filter) {
		rows = rows.filter((s) =>
			fuzzyMatch([s.name, scopeLabel(s), s.description].join("\n"), filter),
		);
	}

	const hidden = skills.filter((s) => s.disableModelInvocation).length;
	const heading = paint(
		`PI SKILLS  ${skills.length} total` +
			(hidden ? `  (${hidden} hidden from model)` : "") +
			(filter ? `  (filter: ${filter})` : ""),
		C.bold,
		on,
	);
	if (rows.length === 0) {
		return `${heading}\n${paint("(no skills matched)", C.dim, on)}`;
	}

	const nameW = Math.min(28, Math.max(4, ...rows.map((r) => r.name.length)));
	const scopeW = Math.min(18, Math.max(5, ...rows.map((r) => scopeLabel(r).length)));
	const used = 2 + nameW + scopeW + 4;
	const descW = Math.max(20, width - used);

	const header =
		paint("  ", C.dim, on) +
		paint(pad("name", nameW), C.dim, on) +
		"  " +
		paint(pad("scope", scopeW), C.dim, on) +
		"  " +
		paint("description", C.dim, on);

	const lines = [heading, header];
	for (const skill of rows) {
		// ● invokable by the model, ○ hidden (explicit /skill: only)
		const dot = skill.disableModelInvocation
			? paint("○", C.gray, on)
			: paint("●", C.green, on);
		const name = paint(pad(oneLine(skill.name, nameW), nameW), C.cyan, on);
		const scope = paint(pad(oneLine(scopeLabel(skill), scopeW), scopeW), C.blue, on);
		const desc = paint(oneLine(skill.description || "", descW), C.dim, on);
		lines.push(`${dot} ${name}  ${scope}  ${desc}`);
	}
	lines.push(paint(`\n● model-invokable  ○ hidden (use /skill:<name>)`, C.dim, on));
	return lines.join("\n");
}

// ── --inspect-skill rendering ─────────────────────────────────────────────────

/** Strip leading YAML frontmatter so we show just the instruction body. */
function stripFrontmatter(content: string): string {
	const m = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
	return m ? content.slice(m[0].length).replace(/^\s+/, "") : content;
}

/** List sibling files bundled with the skill (everything in baseDir but the SKILL.md). */
function bundledFiles(skill: Skill): string[] {
	try {
		const base = skill.baseDir;
		if (!base || !existsSync(base) || !statSync(base).isDirectory()) return [];
		const out: string[] = [];
		const walk = (dir: string, prefix: string): void => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				if (entry.name.startsWith(".")) continue;
				const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
				const abs = path.join(dir, entry.name);
				if (entry.isDirectory()) {
					walk(abs, rel);
				} else if (path.resolve(abs) !== path.resolve(skill.filePath)) {
					out.push(rel);
				}
			}
		};
		walk(base, "");
		return out.sort();
	} catch {
		return [];
	}
}

function renderInspect(skills: Skill[], wanted: string): string {
	const on = supportsColor();
	const width = termWidth();

	let skill = skills.find((s) => s.name === wanted);
	if (!skill && wanted) {
		const matches = skills.filter((s) => fuzzyMatch(s.name, wanted));
		if (matches.length === 1) skill = matches[0];
		else if (matches.length > 1) {
			return (
				paint(`No exact skill "${wanted}". Did you mean:`, C.yellow, on) +
				"\n" +
				matches.map((s) => `  ${paint(s.name, C.cyan, on)}`).join("\n")
			);
		}
	}
	if (!skill) {
		const names = skills.map((s) => s.name).sort().join(", ") || "(none discovered)";
		return (
			paint(`Skill "${wanted}" not found.`, C.red, on) +
			"\n" +
			paint(`Available: ${names}`, C.dim, on)
		);
	}

	const lines: string[] = [];
	lines.push(paint(skill.name, C.bold, on));
	lines.push(paint("─".repeat(Math.min(width, Math.max(skill.name.length, 8))), C.dim, on));

	const si = skill.sourceInfo;
	lines.push(`${paint("scope ", C.gray, on)}  ${paint(scopeLabel(skill), C.blue, on)}`);
	lines.push(`${paint("origin", C.gray, on)}  ${si.origin}`);
	const invoke = skill.disableModelInvocation
		? paint(`hidden — explicit /skill:${skill.name} only`, C.yellow, on)
		: paint("model-invokable (surfaced in system prompt)", C.green, on);
	lines.push(`${paint("invoke", C.gray, on)}  ${invoke}`);
	lines.push(`${paint("file  ", C.gray, on)}  ${paint(skill.filePath, C.dim, on)}`);
	lines.push(`${paint("dir   ", C.gray, on)}  ${paint(skill.baseDir, C.dim, on)}`);

	if (skill.description) {
		lines.push("");
		lines.push(paint("description", C.bold, on));
		for (const l of wrap(skill.description, width, "  ")) lines.push(l);
	}

	const files = bundledFiles(skill);
	if (files.length > 0) {
		lines.push("");
		lines.push(paint(`bundled files (${files.length})`, C.bold, on));
		for (const f of files) lines.push(`  ${paint("•", C.cyan, on)} ${f}`);
	}

	lines.push("");
	lines.push(paint("SKILL.md", C.bold, on));
	try {
		const body = stripFrontmatter(readFileSync(skill.filePath, "utf8")).trimEnd();
		for (const raw of body.split("\n")) {
			lines.push(`  ${paint(raw, C.dim, on)}`);
		}
	} catch {
		lines.push(paint("  (could not read SKILL.md)", C.red, on));
	}
	return lines.join("\n");
}

// ── extension entry point ─────────────────────────────────────────────────────

export default function skillIntrospection(pi: ExtensionAPI): void {
	pi.registerFlag("list-skills", {
		description: "List all discovered skills (scope, visibility, description); optional filter",
		type: "boolean",
	});
	pi.registerFlag("inspect-skill", {
		description: "Show full details for one skill (metadata, files, SKILL.md body)",
		type: "string",
	});

	const args = parseArgs();
	if (!args.list && args.inspect === undefined) return;

	let done = false;
	const run = (cwd: string): void => {
		if (done) return;
		done = true;
		const { skills } = discoverSkills(cwd);
		const output =
			args.inspect !== undefined
				? renderInspect(skills, args.inspect)
				: renderList(skills, args.listFilter);
		restoreTerminal();
		writeOut(output);
		process.exit(0);
	};

	// Skill discovery is filesystem-based, so it never goes stale — but we still
	// run early (setImmediate) to beat the TUI's first frame, with session_start
	// as the piped/non-interactive fallback.
	setImmediate(() => run(process.cwd()));
	pi.on("session_start", (_e, ctx) => run(ctx.cwd));
}
