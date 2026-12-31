# Master Consultoria

Portal em que cada cliente da Master Consultoria entra com a própria senha e vê só os dados dele: comissão por pessoa, vendas por vendedor, margem e itens mais vendidos, por período.

## Como funciona

- `index.html` + `parse.js`: o sistema inteiro (login, painel do cliente, painel do administrador).
- `supabase/schema.sql`: banco com isolamento por linha. Cada usuário pertence a um cliente; o banco recusa qualquer leitura de outro cliente, mesmo que alguém altere o site.
- Acesso por **código de convite**: o administrador gera um código para o cliente; no primeiro acesso o cliente informa o e-mail, cria a própria senha e digita o código. Sem código válido não há cadastro.
- **Desc. retornos** é digitado pelo administrador no painel.
- Entrada de dados hoje: planilha de comissão já calculada, enviada na aba "Importar período". A tabela `sales_items` é o destino da futura integração por API com o sistema de cada cliente.

## Rodar no computador (demonstração)

```powershell
npm install
```

```powershell
node tools/extrair.cjs "C:\caminho\planilha.xlsm" "Nome do Cliente" --seed
```

```powershell
npm run dev
```

Abra http://localhost:5173. Com `config.js` vazio o sistema roda em modo demonstração, lendo `dados-demo/demo.json` (que não vai para o Git).

## Testar o isolamento

```powershell
npm test
```

Sobe um Postgres em memória com o mesmo `schema.sql` e confere que um cliente não lê nem altera nada de outro.

## Colocar no ar

1. Criar um projeto no Supabase e aplicar `supabase/schema.sql`.
2. Carregar o período com `dados-demo/seed.sql`.
3. Criar um convite de administrador: `insert into public.invites (code, role) values ('<código>', 'admin');`
4. Preencher `config.js` com a URL e a chave pública (publishable) do projeto.
5. Publicar a pasta num serviço de site estático e apontar a "Site URL" do Supabase (Authentication → URL Configuration) para o endereço do site.
