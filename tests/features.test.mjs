import test from 'node:test';
import assert from 'node:assert/strict';
import { noteCreationTarget, resolvePageReference } from '../src/utils/noteLinks.ts';
import MarkdownIt from 'markdown-it';
import { registerWikiLinkRule, registerHighlightRule, registerEmbedRule } from '../src/editor/markdownSyntax.ts';
import { parseNote, serializeNote } from '../src/utils/markdown.ts';
import { applyFilters, applySort, computeFormula, selectSavedView, snapshotView, syncActiveView,
  relatedRows, createDefaultDatabase } from '../src/components/database/types.ts';

test('wiki references prefer local path and refuse ambiguous global title', () => {
  const pages = [
    { path: 'work/Plan.md', title: 'Plan', aliases: ['路线图'] },
    { path: 'home/Plan.md', title: 'Plan', aliases: [] },
  ];
  assert.equal(resolvePageReference(pages, 'Plan#目标|显示', 'work/Index.md')?.path, 'work/Plan.md');
  assert.equal(resolvePageReference(pages, '../home/Plan', 'work/Index.md')?.path, 'home/Plan.md');
  assert.equal(resolvePageReference(pages, '路线图', 'Index.md')?.path, 'work/Plan.md');
  assert.equal(resolvePageReference(pages, 'Plan', 'Index.md'), undefined);
  assert.deepEqual(noteCreationTarget('../home/New.md', 'work/Index.md'), {title:'New',folder:'home'});
  assert.equal(noteCreationTarget('../../escape', 'work/Index.md'), null);
});

test('database filters, numeric multi-sort and saved views work across rows', () => {
  const fields = [{ id:'title', name:'标题', type:'text' }, { id:'points', name:'分数', type:'number' }];
  const rows = [
    { id:'1', values:{ title:'A', points:10 } },
    { id:'2', values:{ title:'B', points:2 } },
    { id:'3', values:{ title:'A', points:2 } },
  ];
  const filtered = applyFilters(rows, [{fieldId:'title',op:'equals',value:'A'}], fields);
  assert.deepEqual(filtered.map(r=>r.id), ['1','3']);
  assert.deepEqual(applySort(rows, [{fieldId:'points',desc:false},{fieldId:'title',desc:false}], fields).map(r=>r.id), ['3','2','1']);
  const base = {...createDefaultDatabase('items'), fields, rows, filters:[{fieldId:'title',op:'equals',value:'A'}]};
  const saved = syncActiveView(base);
  const second = { ...saved, views:[...saved.views, snapshotView({...base,filters:[]},'all','全部')], activeViewId:'default' };
  const selected = selectSavedView(second,'all');
  assert.deepEqual(selected.filters, []);
  assert.equal(selected.views.find(view => view.id === 'default').filters.length, 1);
});

test('formula evaluation has no code execution and relations retain identity', () => {
  const fields = [{id:'cost',name:'成本',type:'number'}];
  assert.equal(computeFormula('{成本} * 2 + 1', {id:'a',values:{cost:12}}, fields), '25');
  assert.equal(computeFormula('globalThis.process.exit()', {id:'a',values:{}}, fields), '#ERROR');
  const db = { ...createDefaultDatabase('items'), rows:[
    {id:'a',values:{title:'同名'}}, {id:'b',values:{title:'同名'}}
  ]};
  assert.deepEqual(relatedRows([{rowId:'b'}],db).map(r=>r.id),['b']);
});

test('Markdown link, highlight and embeds survive parse while code examples stay literal', () => {
  const md = new MarkdownIt({ html: true });
  registerWikiLinkRule(md);
  registerHighlightRule(md);
  registerEmbedRule(md, 'database');
  const rendered = md.render('[[Plan#Goal|Roadmap]] ==important==\n\n!db:databases/Tasks.json\n\n`[[code]]`\n\n```md\n!db:example\n```');
  assert.match(rendered, /data-wikilink="" title="Plan#Goal\|Roadmap"/);
  assert.match(rendered, /<mark>important<\/mark>/);
  assert.match(rendered, /data-db-embed="databases\/Tasks.json"/);
  assert.match(rendered, /<code>\[\[code\]\]<\/code>/);
  assert.match(rendered, /!db:example/);
  assert.equal((rendered.match(/data-db-embed/g) ?? []).length, 1);
});

test('frontmatter properties and block-list tags survive note edits', () => {
  const input = '---\ntitle: Plan\nstatus: 进行中\ntags:\n  - 项目\n  - 重要\naliases: [路线图]\n---\n\n# Body';
  const parsed = parseNote(input, 'Plan');
  assert.deepEqual(parsed.tags, ['项目','重要']);
  const saved = serializeNote(parsed, '# Updated');
  assert.match(saved, /status: 进行中/);
  assert.match(saved, /aliases: \[路线图\]/);
  assert.match(saved, /# Updated/);
});
