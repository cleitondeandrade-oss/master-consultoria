// Le uma planilha de comissao calculada e gera:
//   dados-demo/demo.json  (para o modo demonstracao)
//   dados-demo/seed.sql   (para carregar o periodo no banco; use --seed)
// Uso: node tools/extrair.cjs "C:\caminho\planilha.xlsm" "Nome do Cliente" [--seed]
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parseWorkbook } = require('../parse.js');

const [file, clientName, flag] = process.argv.slice(2);
if (!file || !clientName) {
  console.error('Uso: node tools/extrair.cjs <planilha> <nome do cliente> [--seed]');
  process.exit(1);
}
const d = parseWorkbook(XLSX, XLSX.read(fs.readFileSync(file)));
const out = path.join(__dirname, '..', 'dados-demo');
fs.mkdirSync(out, { recursive: true });

// Segundo cliente ficticio, para mostrar o isolamento na demonstracao.
const fake = {
  summary: [
    { id: 9001, person: 'Vendedor A', kind: 'lubrificador', produtos: 120, servicos: 300, cambios: 0, desc_retornos: 0, sort: 0 },
    { id: 9002, person: 'Vendedor B', kind: 'lubrificador', produtos: 80, servicos: 150, cambios: 100, desc_retornos: 0, sort: 1 },
  ],
  items: [
    { section: 'Produtos', code: '1001', description: 'ITEM DE EXEMPLO', param_lub: 10, param_balcao: 5, person: 'Vendedor A', qty: 12, lub_value: 120, balcao_value: 60, sort: 0 },
    { section: 'Produtos', code: '1001', description: 'ITEM DE EXEMPLO', param_lub: 10, param_balcao: 5, person: 'Vendedor B', qty: 8, lub_value: 80, balcao_value: 40, sort: 1 },
  ],
  sales: [
    { seller: 'Vendedor A', code: '1001', description: 'ITEM DE EXEMPLO', qty: 12, total_cost: 600, total_sale: 1200 },
    { seller: 'Vendedor B', code: '1001', description: 'ITEM DE EXEMPLO', qty: 8, total_cost: 400, total_sale: 800 },
  ],
};
const demo = {
  clients: [{ id: 'c1', name: clientName }, { id: 'c2', name: 'Cliente Exemplo (fictício)' }],
  invites: [],
  periods: [
    { id: 'p1', client_id: 'c1', label: d.label, start_date: d.start, end_date: d.end, published: true,
      data: { summary: d.summary.map((r, i) => ({ ...r, id: i + 1 })), items: d.items, sales: d.sales } },
    { id: 'p2', client_id: 'c2', label: d.label, start_date: d.start, end_date: d.end, published: true, data: fake },
  ],
};
fs.writeFileSync(path.join(out, 'demo.json'), JSON.stringify(demo));

if (flag === '--seed') {
  const q = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
  const rows = (table, cols, list) => list.length
    ? `insert into public.${table} (period_id, client_id, ${cols.join(', ')})\nselect p.id, p.client_id, v.* from p, (values\n` +
      list.map((r) => '  (' + cols.map((c) => q(r[c])).join(', ') + ')').join(',\n') + `\n) as v(${cols.join(', ')});\n`
    : '';
  const sql = 'begin;\n' +
    `delete from public.periods where label = ${q(d.label)} and client_id in (select id from public.clients where name = ${q(clientName)});\n` +
    `insert into public.clients (name) values (${q(clientName)}) on conflict (name) do nothing;\n` +
    `insert into public.periods (client_id, label, start_date, end_date) select id, ${q(d.label)}, ${q(d.start)}, ${q(d.end)} from public.clients where name = ${q(clientName)};\n` +
    [['commission_summary', ['person', 'kind', 'produtos', 'servicos', 'cambios', 'desc_retornos', 'sort'], d.summary],
     ['commission_items', ['section', 'code', 'description', 'param_lub', 'param_balcao', 'person', 'qty', 'lub_value', 'balcao_value', 'sort'], d.items],
     ['sales_items', ['seller', 'code', 'description', 'qty', 'total_cost', 'total_sale'], d.sales]]
      .map(([t, cols, list]) => `with p as (select pe.id, pe.client_id from public.periods pe join public.clients c on c.id = pe.client_id where c.name = ${q(clientName)} and pe.label = ${q(d.label)})\n` + rows(t, cols, list))
      .join('') + 'commit;\n';
  fs.writeFileSync(path.join(out, 'seed.sql'), sql);
}

const total = d.summary.reduce((t, r) => t + r.produtos + r.servicos + r.cambios - r.desc_retornos, 0);
console.log(`Periodo ${d.label} | pessoas ${d.summary.length} | itens ${d.items.length} | vendas ${d.sales.length} | comissao total ${total.toFixed(2)}`);
for (const r of d.summary) console.log(`  ${r.person.padEnd(12)} ${r.kind.padEnd(13)} ${(r.produtos + r.servicos + r.cambios - r.desc_retornos).toFixed(2)}`);
