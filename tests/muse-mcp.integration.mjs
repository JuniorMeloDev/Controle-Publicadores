// node --env-file=.env.local tests/muse-mcp.integration.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { Pool } from '@neondatabase/serverless';
import { acessoSetorial, autorizar, autenticar, clientePara, confirmarConsulta, hash, recurso, trocar } from '../app/lib/muse-oauth.js';

// Resolve as importações sem extensão usadas pelos módulos Next.
const hooks = registerHooks({ resolve(s,c,next) {
  try { return next(s,c); } catch (e) {
    if (s.startsWith('.')) return next(s + '.js',c);
    throw e;
  }
} });
const { chamar, ferramentas } = await import('../app/lib/muse-mcp.js');
hooks.deregister();
delete process.env.MUSE_CALLBACK_ORIGINS;
const redirect_uri = 'https://agent.meta.ai/example';
assert.ok(clientePara(redirect_uri));
assert.equal(clientePara('https://agent.meta.ai.example.org/example'), null);
assert.equal(clientePara('http://agent.meta.ai/example'), null);
const verifier = 'v'.repeat(64);
const pedido = { redirect_uri, client_id: clientePara(redirect_uri), resource: recurso(), response_type: 'code',
  code_challenge_method: 'S256', code_challenge: hash(verifier) };
assert.equal(clientePara('https://muse.ai.example.com/callback'), null);
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const db = await pool.connect();
try {
  await db.query('BEGIN');
  await db.query('SET LOCAL search_path = pg_temp');
  await db.query(`
    CREATE TEMP TABLE publicadores(id int PRIMARY KEY,nome_completo text,nome_chamado text,grupo_id int);
    CREATE TEMP TABLE grupos(id int,ativo boolean,nome_grupo text);
    CREATE TEMP TABLE acessos_app(publicador_id int,super_admin boolean,permissoes jsonb);
    CREATE TEMP TABLE muse_acessos_planejados(publicador_id int,recursos text[],revisao int);
    CREATE TEMP TABLE designacoes_recusas_responsaveis(publicador_id int,origem text);
    CREATE TEMP TABLE designacoes_recusas_avisos(id int,destinatario_id int);
    INSERT INTO publicadores(id,nome_completo) VALUES(1,'Ana'),(2,'Bia');
    INSERT INTO acessos_app VALUES(1,false,'{}'),(2,false,'{}');
    INSERT INTO designacoes_recusas_responsaveis VALUES(1,'vida_ministerio'),(2,'limpeza_semanal');
    INSERT INTO designacoes_recusas_avisos VALUES(123,1),(456,2);
    CREATE TEMP TABLE designacoes_respostas(versao text,resposta text);
    CREATE TEMP TABLE relatorios_mensais(publicador_id int,ano_servico int,mes text,participou_ministerio boolean,
      pioneiro_auxiliar boolean,estudos_biblicos int,horas int,observacoes text);
    INSERT INTO relatorios_mensais(publicador_id,ano_servico,mes,horas,observacoes)
      VALUES (1,2027,'Janeiro',10,'restrito'),(2,2027,'Janeiro',20,'restrito');
  `);
  const tabelas = ['designacoes_reuniao','reunioes_privilegios','reunioes_registro','privilegios_tipos',
    'discursos_publicos','limpeza_semanal','eventos_especiais','configuracoes_gerais','campo_designacoes',
    'campo_territorios','campo_saidas','campo_locais','campo_saida_resultados','campo_mapas',
    'reunioes_dados','mural_congregacao','mural_leituras','mural_anexos'];
  await db.query(tabelas.map(t => `CREATE TEMP TABLE ${t} AS SELECT * FROM public.${t} WITH NO DATA;`).join('\n'));
  await db.query(`
    INSERT INTO designacoes_reuniao(id,publicador_id,data_reuniao,nome_parte)
      VALUES (11,1,'2027-02-10','Leitura'),(12,2,'2027-02-10','Oração');
    INSERT INTO campo_territorios(id,numero,mapa_url) VALUES (1,11,'https://example.org/11'),(2,22,'https://example.org/22');
    INSERT INTO grupos VALUES (1,true,'Opala'),(2,true,'Rubi');
    UPDATE publicadores SET grupo_id=id;
    ALTER TABLE publicadores ADD COLUMN privilegios varchar[] DEFAULT '{}';
    INSERT INTO mural_congregacao(id,tipo,titulo,inicio,publico,grupo_id) VALUES
      (1,'anuncio','Opala',CURRENT_DATE-1,'todos',1),(2,'material','Rubi',CURRENT_DATE-1,'todos',2),
      (3,'anuncio','Restrito',CURRENT_DATE-1,'anciaos',null);
    INSERT INTO reunioes_registro(id,data,tipo,cancelada) VALUES
      (81,CURRENT_DATE+2,'Meio de Semana',false),(82,CURRENT_DATE+3,'Fim de Semana',true);
    INSERT INTO reunioes_dados(data_reuniao,dados_json) VALUES
      (CURRENT_DATE+2,'{"bibleReading":"Salmo 1","living":[{"title":"Estudo","duration":30,"email":"privado"}]}');
    INSERT INTO eventos_especiais(id,data,nome,tipo) VALUES (1,CURRENT_DATE+30,'Regional','Congresso');
    INSERT INTO campo_locais(id,nome) VALUES(1,'Salão');
    INSERT INTO campo_saidas(id,data,horario,modalidade,dirigente_unico,dirigente_publicador_id,grupos,territorios,territorios_por_grupo,local_id)
      VALUES (50,'2027-01-02','08:30','territorio',true,1,'{1,2}','{1,2}','{"1":[1],"2":[2]}',1),
             (51,'2027-01-03','09:00','cartas',false,1,'{2}','{}','{}',1),
             (52,'2027-01-04','09:00','cartas',false,1,'{}','{}','{}',1);
    INSERT INTO campo_designacoes(id,territorio_id,publicador_id,data_designacao)
      VALUES (1,1,1,'2027-02-10'),(2,2,2,'2027-02-10');
  `);
  for (const nome of ['setores','mcp']) {
    const sql = readFileSync(new URL('../scripts/sql/adicionar-muse-' + nome + '.sql', import.meta.url), 'utf8');
    await db.query(sql.replace('BEGIN;', '').replace('COMMIT;', '').replaceAll('CREATE TABLE', 'CREATE TEMP TABLE'));
  }
  await db.query(`INSERT INTO muse_setores(nome,recursos,codigo_hash) VALUES('A','{avisos_recusas,horas}','x');
    INSERT INTO muse_setor_pessoas VALUES(1,1,now()),(1,2,now())`);
  const tokens = [];
  for (const id of [1,2]) {
    const code = await autorizar(db, id, pedido);
    assert.ok(code);
    const params = { ...pedido, grant_type: 'authorization_code', code, code_verifier: verifier };
    assert.equal(await trocar(db, { ...params, code_verifier: 'z'.repeat(64) }), null);
    assert.equal(await trocar(db, { ...params, resource: 'https://example.com' }), null);
    const resposta = await trocar(db, params);
    assert.ok(!('expires_in' in resposta));
    const { access_token } = resposta;
    assert.equal((await db.query('SELECT isfinite(expira_em) AS finita FROM muse_mcp WHERE publicador_id=$1', [id])).rows[0].finita, false);
    assert.equal(await trocar(db, params), null);
    tokens.push(access_token);
    const ops = await acessoSetorial(db, id);
    await autenticar(db, access_token);
    const verificada = async () => (await db.query('SELECT verificado_em FROM muse_mcp WHERE publicador_id=$1', [id])).rows[0].verificado_em;
    assert.equal(await verificada(), null);
    assert.ok((await chamar(db, id, access_token, ops, 'acesso')).somenteLeitura);
    assert.ok(await confirmarConsulta(db, access_token));
    assert.ok(await verificada());
    assert.deepEqual(ferramentas(ops).map(t => t.name), ['acesso','avisos_recusas']);
    assert.ok((await chamar(db, id, access_token, ops, 'horas')).erro);
    assert.ok((await chamar(db, id, access_token, ops, 'avisos_recusas', { publicador_id: 2 })).erro);
    // Preserva a transação externa que isola as tabelas temporárias.
    const tx = { query: (sql, args) => /^(BEGIN|COMMIT|SET LOCAL)/.test(sql) ? null : db.query(sql, args) };
    const resultado = await chamar(tx, id, access_token, ops, 'avisos_recusas');
    assert.equal(resultado.cursor, id === 1 ? '123' : '456');
  }
  const pessoais = ['visao_geral','meu_cadastro','minhas_designacoes','meus_relatorios','meus_territorios','campo_fim_de_semana'];
  await db.query('UPDATE muse_setores SET recursos=$1', [pessoais]);
  const tx = { query: (sql, args) => /^(BEGIN|COMMIT|SET LOCAL)/.test(sql) ? null : db.query(sql, args) };
  for (const id of [1,2]) {
    const ops = await acessoSetorial(db, id);
    assert.deepEqual(ops, pessoais);
    const pedir = (op, args) => chamar(tx, id, tokens[id-1], ops, op, args);
    for (const op of ops) {
      assert.ok((await pedir(op, { publicador_id: 3-id })).erro);
      assert.ok((await pedir(op, { pessoa: 'Outro' })).erro);
    }
    assert.ok((await pedir('designacoes')).erro);
    assert.ok((await pedir('agenda_campo')).erro);
    const painel = await pedir('visao_geral');
    assert.deepEqual(painel.mural.map(p => p.titulo), [id === 1 ? 'Opala' : 'Rubi']);
    assert.equal(painel.proximasReunioes[0].programacao.leitura, 'Salmo 1');
    assert.equal(painel.proximasReunioes[0].programacao.secoes[2].partes[0].duracao, 30);
    assert.equal(painel.cancelamentosDaSemana.length, 1);
    assert.equal(painel.eventosEspeciais[0].nome, 'Regional');
    assert.ok(!JSON.stringify(painel).includes('privado'));
    assert.ok((await pedir('visao_geral', { secao: 'admin' })).erro);
    assert.ok((await pedir('campo_fim_de_semana', { grupo: 'Outro' })).erro);
    const campo = await pedir('campo_fim_de_semana', { inicio: '2027-01-02', fim: '2027-01-04' });
    assert.equal(campo.saidas.length, id);
    assert.deepEqual(campo.saidas[0].mapas.map(m => m.href), ['https://example.org/' + id * 11]);
    assert.match(campo.saidas[0].detalhes, /08:30.*Salão.*Dirigente: Ana/);
    assert.equal((await pedir('meu_cadastro')).cadastro.nome_completo, id === 1 ? 'Ana' : 'Bia');
    const { designacoes } = await pedir('minhas_designacoes', { inicio: '2027-02-01', fim: '2027-02-28' });
    assert.deepEqual(designacoes.map(d => d.parte), [id === 1 ? 'Leitura' : 'Oração']);
    const { relatorios } = await pedir('meus_relatorios', { ano_servico: 2027 });
    assert.deepEqual(relatorios.map(r => r.horas), [id * 10]);
    assert.ok(!('observacoes' in relatorios[0]));
    assert.deepEqual((await pedir('meus_territorios')).territorios.map(t => Number(t.numero)), [id * 11]);
  }
  await db.query('DELETE FROM muse_mcp WHERE publicador_id=1');
  assert.equal(await autenticar(db, tokens[0]), undefined);
  assert.equal(await confirmarConsulta(db, tokens[0]), false);
  assert.equal((await autenticar(db, tokens[1])).publicador_id, 2);
  await db.query('DELETE FROM muse_setor_pessoas WHERE publicador_id=2');
  assert.deepEqual(await acessoSetorial(db, 2), []);
  console.log('OAuth, isolamento dos avisos e revogação verificados.');
} finally {
  await db.query('ROLLBACK');
  db.release();
  await pool.end();
}
