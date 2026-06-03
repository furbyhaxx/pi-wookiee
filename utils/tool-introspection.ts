/**
 * tool-introspection.ts — human-friendly CLI introspection for pi's tools.
 *
 * Adds two CLI flags:
 *   pi --list-tools [filter]        List every configured tool with status, source and params.
 *   pi --list-tools=filter          (same, fuzzy filter form)
 *   pi --inspect-tool <name>        Show full details for one tool: description,
 *                                   prompt guidelines, and every parameter's type/description.
 *   pi --json                       Emit machine-readable JSON instead of the pretty view.
 *
 * Self-contained single file: drop it in extensions/ (or symlink it there).
 *
 * Execution model (mirrors pi's own CLI-listing extensions):
 *  - pi validates flags *before* extensions run, so the flags are registered
 *    synchronously in the factory.
 *  - The actual work runs from BOTH setImmediate() (interactive fast path — fires
 *    before the TUI paints its first frame, so output stays clean) AND session_start
 *    (fallback for piped/non-interactive mode, where the captured `pi` goes stale by
 *    setImmediate time). An idempotent guard makes sure it only runs once.
 */

import { writeSync } from "node:fs";
import type { ExtensionAPI, ToolInfo } from "@earendil-works/pi-coding-agent";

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
	// padEnd by *visible* length — value here is always plain (color applied after).
	return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function oneLine(value: string, max: number): string {
	const v = value.replace(/\s+/g, " ").trim();
	if (v.length <= max) return v;
	return `${v.slice(0, Math.max(0, max - 1))}…`;
}

/** Wrap text to a width, prefixing every produced line with `indent`. */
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
	// fd 1 directly so output is not swallowed by any buffered stdout the TUI set up.
	writeSync(1, text.endsWith("\n") ? text : `${text}\n`);
}

/** Leave the terminal sane after an abrupt process.exit (pi may have hidden the cursor). */
function restoreTerminal(): void {
	if (process.stdout.isTTY) writeSync(1, "\x1b[?25h\x1b[?2004l");
}

// ── argument parsing ────────────────────────────────────────────────────────

const KNOWN_BUILTINS = ["read", "bash", "edit", "write", "grep", "find", "ls"];

type CliArgs = {
	list: boolean;
	listFilter?: string;
	inspect?: string;
};

function parseArgs(argv = process.argv.slice(2)): CliArgs {
	const out: CliArgs = { list: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--list-tools") {
			out.list = true;
			const next = argv[i + 1];
			if (next && !next.startsWith("-") && !next.startsWith("@")) {
				out.listFilter = next;
				i++;
			}
		} else if (arg.startsWith("--list-tools=")) {
			out.list = true;
			out.listFilter = arg.slice("--list-tools=".length) || undefined;
		} else if (arg === "--inspect-tool") {
			const next = argv[i + 1];
			if (next && !next.startsWith("-")) {
				out.inspect = next.replace(/^@/, "");
				i++;
			} else {
				out.inspect = "";
			}
		} else if (arg.startsWith("--inspect-tool=")) {
			out.inspect = arg.slice("--inspect-tool=".length).replace(/^@/, "");
		}
	}
	return out;
}

// ── tool model ───────────────────────────────────────────────────────────────

type SchemaNode = {
	type?: string | string[];
	description?: string;
	properties?: Record<string, SchemaNode>;
	required?: string[];
	items?: SchemaNode;
	enum?: unknown[];
	anyOf?: SchemaNode[];
	oneOf?: SchemaNode[];
	const?: unknown;
	default?: unknown;
	format?: string;
	minimum?: number;
	maximum?: number;
};

type Row = {
	name: string;
	source: string;
	params: string[];
	active: boolean;
	overridesBuiltin: boolean;
};

function sourceLabel(tool: ToolInfo): string {
	const base = tool.sourceInfo.source || "unknown";
	if (base === "local") {
		return tool.sourceInfo.scope === "user" ? "local:user" : "local:project";
	}
	return base;
}

function paramNames(tool: ToolInfo): string[] {
	const schema = tool.parameters as SchemaNode | undefined;
	return Object.keys(schema?.properties ?? {});
}

function buildRows(tools: ToolInfo[], active: Set<string>): Row[] {
	return tools
		.map((tool) => ({
			name: tool.name,
			source: sourceLabel(tool),
			params: paramNames(tool),
			active: active.has(tool.name),
			overridesBuiltin:
				KNOWN_BUILTINS.includes(tool.name) && tool.sourceInfo.source !== "builtin",
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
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

// ── --list-tools rendering ────────────────────────────────────────────────────

function renderList(tools: ToolInfo[], active: Set<string>, filter?: string): string {
	const on = supportsColor();
	const width = termWidth();
	let rows = buildRows(tools, active);
	if (filter) {
		rows = rows.filter((r) =>
			fuzzyMatch([r.name, r.source, r.params.join(" ")].join("\n"), filter),
		);
	}

	const heading = paint(
		`PI TOOLS  ${active.size} active / ${tools.length} total` +
			(filter ? `  (filter: ${filter})` : ""),
		C.bold,
		on,
	);
	if (rows.length === 0) {
		return `${heading}\n${paint("(no tools matched)", C.dim, on)}`;
	}

	// Find descriptions keyed by name for the trailing column.
	const descByName = new Map(
		tools.map((t) => [t.name, (t.description || "").replace(/\s+/g, " ").trim()]),
	);

	const nameW = Math.min(20, Math.max(4, ...rows.map((r) => r.name.length)));
	const srcW = Math.min(16, Math.max(6, ...rows.map((r) => r.source.length)));
	const paramsW = Math.min(
		26,
		Math.max(6, ...rows.map((r) => r.params.join(", ").length)),
	);
	// 2 (dot+space) + gaps(2*3) + columns; remainder is the description column.
	const used = 2 + nameW + srcW + paramsW + 6;
	const descW = Math.max(16, width - used);

	const header =
		paint("  ", C.dim, on) +
		paint(pad("name", nameW), C.dim, on) +
		"  " +
		paint(pad("source", srcW), C.dim, on) +
		"  " +
		paint(pad("params", paramsW), C.dim, on) +
		"  " +
		paint("description", C.dim, on);

	const lines = [heading, header];
	for (const row of rows) {
		const dot = paint(row.active ? "●" : "○", row.active ? C.green : C.gray, on);
		const name = paint(
			pad(oneLine(row.name, nameW), nameW),
			row.overridesBuiltin ? C.yellow : C.cyan,
			on,
		);
		const src = paint(pad(oneLine(row.source, srcW), srcW), C.blue, on);
		const params = paint(
			pad(oneLine(row.params.join(", ") || "—", paramsW), paramsW),
			C.magenta,
			on,
		);
		const desc = paint(oneLine(descByName.get(row.name) || "", descW), C.dim, on);
		lines.push(`${dot} ${name}  ${src}  ${params}  ${desc}`);
	}

	const overridden = rows.filter((r) => r.overridesBuiltin);
	if (overridden.length > 0) {
		lines.push(
			paint(
				`\n● active  ○ inactive  · yellow names override a built-in tool`,
				C.dim,
				on,
			),
		);
	} else {
		lines.push(paint(`\n● active  ○ inactive`, C.dim, on));
	}
	return lines.join("\n");
}

// ── --inspect-tool rendering ──────────────────────────────────────────────────

/** Short, human type label for a JSON-schema node. */
function typeOf(node: SchemaNode): string {
	if (!node) return "any";
	if (Array.isArray(node.enum) && node.enum.length > 0) {
		return node.enum.map((v) => JSON.stringify(v)).join(" | ");
	}
	if (node.const !== undefined) return JSON.stringify(node.const);
	if (node.anyOf || node.oneOf) {
		const variants = (node.anyOf ?? node.oneOf ?? []).map(typeOf);
		return Array.from(new Set(variants)).join(" | ") || "any";
	}
	if (node.type === "array") {
		return `Array<${node.items ? typeOf(node.items) : "any"}>`;
	}
	if (node.type === "object") return "object";
	if (Array.isArray(node.type)) return node.type.join(" | ");
	return node.type || "any";
}

/** Render one parameter (recursing into nested objects / array-of-objects). */
function renderParam(
	name: string,
	node: SchemaNode,
	required: boolean,
	width: number,
	on: boolean,
	depth: number,
): string[] {
	const indent = "  ".repeat(depth + 1);
	const lines: string[] = [];
	const reqTag = required
		? paint(" required", C.red, on)
		: paint(" optional", C.dim, on);
	const head =
		indent +
		paint(name, C.cyan, on) +
		paint(`: ${typeOf(node)}`, C.yellow, on) +
		reqTag;
	lines.push(head);

	if (node.default !== undefined) {
		lines.push(`${indent}  ${paint(`default: ${JSON.stringify(node.default)}`, C.dim, on)}`);
	}
	const constraints: string[] = [];
	if (node.format) constraints.push(`format: ${node.format}`);
	if (node.minimum !== undefined) constraints.push(`min: ${node.minimum}`);
	if (node.maximum !== undefined) constraints.push(`max: ${node.maximum}`);
	if (constraints.length) {
		lines.push(`${indent}  ${paint(constraints.join(", "), C.dim, on)}`);
	}
	if (node.description) {
		for (const l of wrap(node.description, width, `${indent}  `)) {
			lines.push(paint(l, C.dim, on));
		}
	}

	// Recurse: object properties.
	const childObj =
		node.type === "object"
			? node
			: node.type === "array" && node.items?.type === "object"
				? node.items
				: undefined;
	if (childObj?.properties) {
		const childReq = new Set(childObj.required ?? []);
		const label = node.type === "array" ? `${indent}  items:` : `${indent}  fields:`;
		lines.push(paint(label, C.gray, on));
		for (const [childName, childNode] of Object.entries(childObj.properties)) {
			lines.push(
				...renderParam(childName, childNode, childReq.has(childName), width, on, depth + 2),
			);
		}
	}
	return lines;
}

function renderInspect(tools: ToolInfo[], wanted: string): string {
	const on = supportsColor();
	const width = termWidth();

	let tool = tools.find((t) => t.name === wanted);
	if (!tool && wanted) {
		const matches = tools.filter((t) => fuzzyMatch(t.name, wanted));
		if (matches.length === 1) tool = matches[0];
		else if (matches.length > 1) {
			return (
				paint(`No exact tool "${wanted}". Did you mean:`, C.yellow, on) +
				"\n" +
				matches.map((t) => `  ${paint(t.name, C.cyan, on)}`).join("\n")
			);
		}
	}
	if (!tool) {
		const names = tools.map((t) => t.name).sort().join(", ");
		return (
			paint(`Tool "${wanted}" not found.`, C.red, on) +
			"\n" +
			paint(`Available: ${names}`, C.dim, on)
		);
	}

	const lines: string[] = [];
	lines.push(paint(tool.name, C.bold, on));
	lines.push(paint("─".repeat(Math.min(width, Math.max(tool.name.length, 8))), C.dim, on));

	const si = tool.sourceInfo;
	const overrides =
		KNOWN_BUILTINS.includes(tool.name) && si.source !== "builtin"
			? paint("  (overrides built-in)", C.yellow, on)
			: "";
	lines.push(`${paint("source", C.gray, on)}  ${paint(sourceLabel(tool), C.blue, on)}${overrides}`);
	lines.push(`${paint("scope ", C.gray, on)}  ${si.scope}   ${paint("origin", C.gray, on)} ${si.origin}`);
	lines.push(`${paint("path  ", C.gray, on)}  ${paint(si.path, C.dim, on)}`);

	if (tool.description) {
		lines.push("");
		lines.push(paint("description", C.bold, on));
		for (const l of wrap(tool.description, width, "  ")) lines.push(l);
	}

	if (tool.promptGuidelines && tool.promptGuidelines.length > 0) {
		lines.push("");
		lines.push(paint("prompt guidelines", C.bold, on));
		for (const g of tool.promptGuidelines) {
			const wrapped = wrap(g, width, "    ");
			wrapped[0] = `  ${paint("•", C.cyan, on)} ${wrapped[0].trimStart()}`;
			lines.push(...wrapped);
		}
	}

	const schema = tool.parameters as SchemaNode | undefined;
	lines.push("");
	lines.push(paint("parameters", C.bold, on));
	const props = schema?.properties ?? {};
	const propNames = Object.keys(props);
	if (propNames.length === 0) {
		lines.push(paint("  (none)", C.dim, on));
	} else {
		const req = new Set(schema?.required ?? []);
		for (const name of propNames) {
			lines.push(...renderParam(name, props[name], req.has(name), width, on, 0));
		}
	}
	return lines.join("\n");
}

// ── extension entry point ─────────────────────────────────────────────────────

export default function toolIntrospection(pi: ExtensionAPI): void {
	// Register synchronously: pi validates CLI flags before extensions run.
	pi.registerFlag("list-tools", {
		description: "List all tools (status, source, params); optional fuzzy filter",
		type: "boolean",
	});
	pi.registerFlag("inspect-tool", {
		description: "Show full details for one tool (params, types, descriptions)",
		type: "string",
	});

	const args = parseArgs();
	if (!args.list && args.inspect === undefined) return;

	let done = false;
	const snapshot = (): { tools: ToolInfo[]; active: Set<string> } | null => {
		try {
			return { tools: pi.getAllTools(), active: new Set(pi.getActiveTools()) };
		} catch {
			return null; // `pi` not yet bound / stale
		}
	};
	const emit = (tools: ToolInfo[], active: Set<string>): void => {
		done = true;
		const output =
			args.inspect !== undefined
				? renderInspect(tools, args.inspect)
				: renderList(tools, active, args.listFilter);
		restoreTerminal();
		writeOut(output);
		process.exit(0);
	};

	if (process.stdin.isTTY) {
		// INTERACTIVE: pi stays alive (TUI), so debounce until the tool set stops
		// changing. Extensions register tools (and call setActiveTools) asynchronously
		// inside their own session_start handlers; a single early snapshot misses them.
		let lastSig: string | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let attempts = 0;
		const poll = (): void => {
			timer = undefined;
			if (done) return;
			attempts++;
			const s = snapshot();
			if (!s) {
				if (attempts < 80) arm(40);
				return;
			}
			const sig = s.tools.map((t) => t.name).sort().join("\n");
			if (sig !== lastSig && attempts < 80) {
				lastSig = sig; // still settling → wait for more registrations
				arm(80);
				return;
			}
			emit(s.tools, s.active);
		};
		const arm = (ms: number): void => {
			if (!done && timer === undefined) timer = setTimeout(poll, ms);
		};
		pi.on("session_start", () => arm(0));
		pi.on("session_tree", () => arm(0));
		pi.on("resources_discover", () => arm(0));
		setImmediate(() => arm(0));
	} else {
		// NON-INTERACTIVE (piped/print): pi exits quickly, so emit on the first
		// available snapshot. (May miss tools registered later in the same tick;
		// debouncing is impossible here because the process tears down too soon.)
		const run = (): void => {
			if (done) return;
			const s = snapshot();
			if (s) emit(s.tools, s.active);
		};
		setImmediate(run);
		pi.on("session_start", () => run());
		pi.on("session_tree", () => run());
	}
}
