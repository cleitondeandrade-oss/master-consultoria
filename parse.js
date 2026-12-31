// Le a planilha de comissao ja calculada (valores que o Excel salvou) e devolve os dados do periodo.
// Funciona no navegador (window.parseWorkbook) e no Node (require).
(function (root) {
  function parseWorkbook(XLSX, wb) {
    const cellOf = (ws, r, c) => {
      const x = ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
      return x === undefined ? null : x.v;
    };
    const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
    const money = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : 0);
    const qtyOf = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : 0);

    // Aba de calculo: a que tem "Item" na coluna B.
    let ws = null;
    for (const n of wb.SheetNames) {
      const s = wb.Sheets[n];
      for (let r = 1; r <= 20 && !ws; r++) if (text(cellOf(s, r, 2)) === 'Item') ws = s;
      if (ws) break;
    }
    if (!ws) throw new Error('Não encontrei a aba de cálculo da comissão nesta planilha.');
    const range = XLSX.utils.decode_range(ws['!ref']);
    const lastRow = range.e.r + 1;
    const lastCol = range.e.c + 1;

    // Titulo com o periodo, ex.: "... - 26/11 a 25/12/2026"
    let label = '';
    let start = null;
    let end = null;
    for (let r = 1; r <= 4 && !label; r++) {
      const t = text(cellOf(ws, r, 2));
      const m = t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*a\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (m) {
        const ey = +m[6];
        const sy = m[3] ? +m[3] : +m[2] > +m[5] ? ey - 1 : ey;
        const p = (n) => String(n).padStart(2, '0');
        start = `${sy}-${p(m[2])}-${p(m[1])}`;
        end = `${ey}-${p(m[5])}-${p(m[4])}`;
        label = `${p(m[1])}/${p(m[2])}/${sy} a ${p(m[4])}/${p(m[5])}/${ey}`;
      }
    }

    const items = [];
    const people = [];
    let lastData = 0;
    let anyQty = false;
    let sort = 0;
    for (let hr = 1; hr <= lastRow; hr++) {
      if (text(cellOf(ws, hr, 2)) !== 'Item') continue;
      const section = text(cellOf(ws, hr - 1, 2)) || 'Itens';
      const cols = [];
      for (let c = 6; c <= lastCol; c++) {
        const n = text(cellOf(ws, hr, c));
        if (n) {
          cols.push([n, c]);
          if (!people.includes(n)) people.push(n);
        }
      }
      for (let r = hr + 2; r <= lastRow; r++) {
        const code = cellOf(ws, r, 2);
        if (typeof code !== 'number') break;
        lastData = r;
        for (const [name, c] of cols) {
          const q = cellOf(ws, r, c);
          if (typeof q === 'number') anyQty = true;
          items.push({
            section,
            code: String(code),
            description: text(cellOf(ws, r, 3)),
            param_lub: money(cellOf(ws, r, 4)),
            param_balcao: money(cellOf(ws, r, 5)),
            person: name,
            qty: qtyOf(q),
            lub_value: money(cellOf(ws, r, c + 1)),
            balcao_value: money(cellOf(ws, r, c + 2)),
            sort: sort++,
          });
        }
      }
    }
    if (!items.length) throw new Error('A aba de cálculo não tem itens.');
    if (!anyQty) throw new Error('A planilha ainda não foi calculada: as quantidades estão vazias.');

    // Resumo: linha de titulos (texto na coluna D) e uma linha por pessoa logo abaixo.
    const summary = [];
    const upper = people.map((p) => p.toUpperCase());
    for (let r = lastData + 1; r <= lastRow; r++) {
      if (typeof cellOf(ws, r, 4) !== 'string') continue;
      for (let s = r + 1; s <= lastRow; s++) {
        const person = text(cellOf(ws, s, 3));
        if (!person) break;
        summary.push({
          person,
          kind: upper.includes(person.toUpperCase()) ? 'lubrificador' : 'balcao',
          produtos: money(cellOf(ws, s, 4)),
          servicos: money(cellOf(ws, s, 5)),
          cambios: money(cellOf(ws, s, 6)),
          desc_retornos: money(cellOf(ws, s, 7)),
          sort: summary.length,
        });
      }
      break;
    }
    if (!summary.length) throw new Error('Não encontrei o resumo por pessoa na aba de cálculo.');

    // Vendas: uma aba por pessoa, com o mesmo nome do cabecalho.
    const sales = [];
    for (const name of people) {
      const sn = wb.SheetNames.find((n) => n.trim().toUpperCase() === name.toUpperCase());
      if (!sn) continue;
      const s = wb.Sheets[sn];
      const last = XLSX.utils.decode_range(s['!ref']).e.r + 1;
      for (let r = 2; r <= last; r++) {
        const code = cellOf(s, r, 1);
        if (code === null || code === '') continue;
        sales.push({
          seller: name,
          code: String(code),
          description: text(cellOf(s, r, 2)),
          qty: qtyOf(cellOf(s, r, 3)),
          total_cost: money(cellOf(s, r, 4)),
          total_sale: money(cellOf(s, r, 5)),
        });
      }
    }

    return { label: label || 'Período sem data', start, end, people, summary, items, sales };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { parseWorkbook };
  else root.parseWorkbook = parseWorkbook;
})(typeof self !== 'undefined' ? self : this);
