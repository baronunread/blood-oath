// Usage: bun scripts/bump-version.ts <version>
//
// Example: bun scripts/bump-version.ts 0.3.0-rc.3
//
// Updates every oath*/package.blood version line, client/package.json, and the user-facing
// v<version>/<version> references in README.md, client/README.md,
// docs/src/snippets/package.blood.txt and docs/src/content/docs/**/*.mdx.
// The current version is read from client/package.json. Fails without writing anything when the
// version is invalid, a package version does not match the current version, a version line is
// missing or duplicated, or no user-facing reference is found. Does not edit CHANGELOG.md, tests,
// fixtures or vendored packages.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function fail(message: string): never {
    console.error(`bump-version: ${message}`);
    process.exit(1);
}

const args = process.argv.slice(2);
if (args.length !== 1) fail("usage: bun scripts/bump-version.ts <version>");
const next = args[0];
if (!versionPattern.test(next)) fail(`invalid version "${next}"`);

const clientPackagePath = join(root, "client/package.json");
const clientPackage = readFileSync(clientPackagePath, "utf8");
const versionLines = (text: string) => {
    const found: number[] = [];
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
        if (/^\s*"version"\s*:/.test(lines[i])) found.push(i);
    }
    return found;
};

const clientVersionLines = versionLines(clientPackage);
if (clientVersionLines.length !== 1) fail(`client/package.json: expected one version line, found ${clientVersionLines.length}`);
const clientMatch = /^(\s*"version"\s*:\s*")([^"]*)(".*)$/.exec(clientPackage.split("\n")[clientVersionLines[0]]);
if (!clientMatch) fail("client/package.json: could not parse version line");
const current = clientMatch[2];

if (current === next) {
    console.log(`already at ${next}; nothing to do`);
    process.exit(0);
}

const errors: string[] = [];
const staged = new Map<string, string>();

// Package versions.
const packageFiles: string[] = [];
for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("oath")) continue;
    const path = join(root, entry.name, "package.blood");
    if (existsSync(path)) packageFiles.push(path);
}
packageFiles.sort();
if (packageFiles.length === 0) fail("no oath*/package.blood files found");

let versionFields = 0;
for (const path of packageFiles) {
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");
    const matches: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
        if (/^\s*version\s*:/.test(lines[i])) matches.push(i);
    }
    if (matches.length !== 1) {
        errors.push(`${path}: expected one version line, found ${matches.length}`);
        continue;
    }
    const match = /^(\s*version\s*:\s*")([^"]*)(".*)$/.exec(lines[matches[0]]);
    if (!match) {
        errors.push(`${path}: could not parse version line`);
        continue;
    }
    if (match[2] !== current) {
        errors.push(`${path}: version "${match[2]}" does not match client/package.json "${current}"`);
        continue;
    }
    lines[matches[0]] = `${match[1]}${next}${match[3]}`;
    staged.set(path, lines.join("\n"));
    versionFields += 1;
}

// client/package.json.
{
    const lines = clientPackage.split("\n");
    lines[clientVersionLines[0]] = `${clientMatch[1]}${next}${clientMatch[3]}`;
    staged.set(clientPackagePath, lines.join("\n"));
    versionFields += 1;
}

// User-facing docs.
const explicitFiles = [
    join(root, "README.md"),
    join(root, "client/README.md"),
    join(root, "docs/src/snippets/package.blood.txt"),
];
for (const path of explicitFiles) {
    if (!existsSync(path)) errors.push(`missing file: ${path}`);
}

const mdxFiles: string[] = [];
function walk(dir: string) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile() && entry.name.endsWith(".mdx")) mdxFiles.push(path);
    }
}
walk(join(root, "docs/src/content/docs"));
mdxFiles.sort();

let references = 0;
const docsFiles = [...explicitFiles, ...mdxFiles].filter((path) => existsSync(path));
for (const path of docsFiles) {
    const text = readFileSync(path, "utf8");
    const count = text.split(current).length - 1;
    if (count === 0) continue;
    staged.set(path, text.split(current).join(next));
    references += count;
}

if (errors.length > 0) fail(`no files written:\n  ${errors.join("\n  ")}`);
if (references === 0) fail(`no references to "${current}" found in README.md, client/README.md, docs snippets or docs pages; nothing written`);

for (const [path, text] of staged) writeFileSync(path, text);
console.log(`updated ${staged.size} files: ${versionFields} version fields, ${references} docs references (${current} -> ${next})`);
console.log("remember to update CHANGELOG.md and any docs tests that mention the release version");
