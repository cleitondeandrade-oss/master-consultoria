// Testa o isolamento entre clientes num Postgres real (PGlite, em memoria), com o mesmo schema.sql da producao.
// Uso: npm test
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const db = new PGlite();
let fail = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${name}${cond ? '' : ' ' + extra}`);
  if (!cond) fail++;
};

// Simula o que o Supabase fornece: schema auth, papeis e auth.uid().
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`);
await db.exec(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await db.exec(fs.readFileSync(new URL('../supabase/validacao.sql', import.meta.url), 'utf8'));

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const signup = async (email, code) =>
  (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { invite_code: code }])).id;

// Roda uma consulta como um usuario logado (ou anonimo), do jeito que a API faz.
const as = async (uid, sql, role = 'authenticated') => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid || ''}', false);`);
  try { return { rows: (await db.query(sql)).rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const count = async (uid, table, role) => {
  const r = await as(uid, `select count(*)::int n from public.${table}`, role);
  return r.error ? 'erro' : r.rows[0].n;
};

// Dois clientes, cada um com um periodo e dados.
const A = (await one(`insert into public.clients (name) values ('Cliente A') returning id`)).id;
const B = (await one(`insert into public.clients (name) values ('Cliente B') returning id`)).id;
for (const [c, n] of [[A, 3], [B, 5]]) {
  const p = (await one(`insert into public.periods (client_id, label) values ($1, 'P1') returning id`, [c])).id;
  for (let i = 0; i < n; i++) {
    await db.query(`insert into public.commission_summary (period_id, client_id, person, kind, produtos) values ($1,$2,'x','lubrificador',10)`, [p, c]);
    await db.query(`insert into public.commission_items (period_id, client_id, section, code, person) values ($1,$2,'s','1','x')`, [p, c]);
    await db.query(`insert into public.sales_items (period_id, client_id, seller, code, total_sale) values ($1,$2,'x','1',100)`, [p, c]);
  }
}
const hidden = (await one(`insert into public.periods (client_id, label, published) values ($1, 'Oculto', false) returning id`, [A])).id;
await db.query(`insert into public.sales_items (period_id, client_id, seller, code) values ($1,$2,'x','1')`, [hidden, A]);

await db.exec(`insert into public.invites (code, role, client_id) values ('ADM', 'admin', null), ('CODA', 'client', '${A}'), ('CODB', 'client', '${B}')`);

// Cadastro
let err = null;
try { await signup('intruso@x.com', 'ERRADO'); } catch (e) { err = e.message; }
check('cadastro sem convite valido e recusado', !!err);
try { err = null; await signup('semcodigo@x.com', null); } catch (e) { err = e.message; }
check('cadastro sem codigo e recusado', !!err);
const admin = await signup('admin@x.com', 'ADM');
const ua = await signup('a@x.com', 'CODA');
const ub = await signup('b@x.com', 'CODB');
try { err = null; await signup('outro@x.com', 'CODA'); } catch (e) { err = e.message; }
check('convite nao pode ser usado duas vezes', !!err);
check('usuarios recusados nao ficam no banco', (await one(`select count(*)::int n from auth.users`)).n === 3);

// Leitura
check('cliente A ve so os 3 resumos dele', (await count(ua, 'commission_summary')) === 3);
check('cliente B ve so os 5 resumos dele', (await count(ub, 'commission_summary')) === 5);
check('cliente A ve so as 3 vendas publicadas dele', (await count(ua, 'sales_items')) === 3);
check('cliente A ve so os 3 itens dele', (await count(ua, 'commission_items')) === 3);
check('cliente A ve 1 cliente (ele mesmo)', (await count(ua, 'clients')) === 1);
check('cliente A ve 1 periodo (o oculto nao aparece)', (await count(ua, 'periods')) === 1);
check('cliente A nao ve convites', (await count(ua, 'invites')) === 0);
check('cliente A ve so o proprio perfil', (await count(ua, 'profiles')) === 1);
const peek = await as(ua, `select count(*)::int n from public.sales_items where client_id = '${B}'`);
check('cliente A pedindo dados de B recebe zero linhas', peek.rows && peek.rows[0].n === 0);
check('admin ve os 8 resumos', (await count(admin, 'commission_summary')) === 8);
check('admin ve as 9 vendas (inclui periodo oculto)', (await count(admin, 'sales_items')) === 9);
check('visitante sem login nao le nada', (await count(null, 'sales_items', 'anon')) === 'erro');
check('usuario logado sem perfil nao ve nada', (await count('00000000-0000-0000-0000-000000000001', 'sales_items')) === 0);

// Escrita
const changed = async (uid, sql) => { const r = await as(uid, sql + ' returning 1'); return r.error ? 0 : r.rows.length; };
check('cliente nao altera comissao', (await changed(ua, `update public.commission_summary set produtos = 999`)) === 0);
check('cliente nao apaga vendas', (await changed(ua, `delete from public.sales_items`)) === 0);
check('cliente nao vira admin', (await changed(ua, `update public.profiles set role = 'admin'`)) === 0);
check('cliente nao troca de cliente', (await changed(ua, `update public.profiles set client_id = '${B}'`)) === 0);
check('cliente nao cria convite', (await changed(ua, `insert into public.invites (code, role) values ('X', 'admin')`)) === 0);
check('cliente nao insere venda em outro cliente', (await changed(ua, `insert into public.sales_items (period_id, client_id, seller, code) select id, client_id, 'x', '1' from public.periods limit 1`)) === 0);
check('dados continuam intactos', (await one(`select count(*)::int n from public.sales_items`)).n === 9 && (await one(`select count(*)::int n from public.profiles where role = 'admin'`)).n === 1);
check('admin altera desc. retornos', (await changed(admin, `update public.commission_summary set desc_retornos = 5 where client_id = '${A}'`)) === 3);
check('admin cria convite', (await changed(admin, `insert into public.invites (code, role, client_id) values ('NOVO', 'client', '${B}')`)) === 1);
const cross = await as(admin, `insert into public.sales_items (period_id, client_id, seller, code) select p.id, '${B}', 'x', '1' from public.periods p where p.client_id = '${A}' limit 1`);
check('linha nao pode apontar para periodo de outro cliente', !!cross.error);

// Validacao do periodo pelo cliente
const pA = (await one(`select id from public.periods where client_id = $1 and published`, [A])).id;
const pB = (await one(`select id from public.periods where client_id = $1`, [B])).id;
const up = (p, c, s) => `insert into public.period_validations (period_id, client_id, status, note, validated_by) values ('${p}', '${c}', '${s}', 'nota', '${admin}') on conflict (period_id) do update set status = excluded.status, note = excluded.note`;
check('cliente A valida o proprio periodo', (await changed(ua, up(pA, A, 'inconforme'))) === 1);
check('cliente A troca a resposta para OK', (await changed(ua, up(pA, A, 'ok'))) === 1);
const v = await one(`select status, validated_by from public.period_validations where period_id = $1`, [pA]);
check('banco grava quem validou (nao aceita autor falso)', v.status === 'ok' && v.validated_by === ua);
check('cliente A nao valida periodo de B', (await changed(ua, up(pB, B, 'ok'))) === 0);
check('cliente A nao valida periodo oculto', (await changed(ua, up(hidden, A, 'ok'))) === 0);
check('cliente B nao ve a validacao de A', (await count(ub, 'period_validations')) === 0);
check('cliente B nao altera a validacao de A', (await changed(ub, `update public.period_validations set status = 'inconforme'`)) === 0);
check('admin ve a validacao', (await count(admin, 'period_validations')) === 1);
check('status invalido e recusado', (await changed(ua, up(pA, A, 'talvez'))) === 0);

// Carga real (se existir): o seed gerado pela planilha entra sem erro.
const seed = new URL('../dados-demo/seed.sql', import.meta.url);
if (fs.existsSync(seed)) {
  await db.exec(fs.readFileSync(seed, 'utf8'));
  const t = await one(`select sum(produtos + servicos + cambios - desc_retornos)::float t, count(*)::int n from public.commission_summary s join public.clients c on c.id = s.client_id where c.name not in ('Cliente A', 'Cliente B')`);
  check(`carga da planilha entra no banco (${t.n} pessoas, total ${t.t})`, t.n > 0);
  check('cliente A continua sem ver a carga nova', (await count(ua, 'commission_summary')) === 3);
}

console.log(fail ? `\n${fail} teste(s) falharam` : '\nTodos os testes passaram');
process.exit(fail ? 1 : 0);
