import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
// This retained audit uses private, machine-local fixtures and is deliberately
// separate from the reproducible suite. Never commit those staff fixtures.
const localOnly=new Set(process.argv.includes('--with-local-audit') ? [] : ['personnel-public.test.cjs','template-reference.test.cjs','public-signin-template.test.cjs']);
const files=readdirSync(new URL('../tests/',import.meta.url)).filter(n=>/\.test\.(cjs|mjs)$/.test(n)&&!localOnly.has(n)).map(n=>'tests/'+n);
const result=spawnSync(process.execPath,['--test','--test-concurrency=2',...files],{stdio:'inherit',cwd:new URL('../',import.meta.url)});
if(result.error)throw result.error;
process.exit(result.status??1);
