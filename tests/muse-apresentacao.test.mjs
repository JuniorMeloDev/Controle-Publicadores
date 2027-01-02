import test from 'node:test';
import assert from 'node:assert/strict';
import { apresentarAcesso } from '../app/lib/muse-apresentacao.js';
import { consultasPessoais } from '../app/lib/muse-acessos.js';
import { leituras } from '../app/lib/muse-oauth.js';

test('Publicador recebe todos os assuntos e exemplos sem acesso administrativo', () => {
  const mensagem = apresentarAcesso(Object.keys(consultasPessoais));
  for (const tema of ['assembleias', 'Mural', 'leitura bíblica', 'dirigente', 'mapas', 'designações', 'relatórios', 'territórios', 'cadastro'])
    assert.ok(mensagem.includes(tema), tema);
  assert.doesNotMatch(mensagem, /Escala da congregação|Presenças|Avisos de recusas|visao_geral/);
  assert.equal(mensagem.match(/“/g).length, 8);
});

test('cada permissão de leitura tem exemplo próprio e não amplia os demais', () => {
  for (const op of leituras) {
    const mensagem = apresentarAcesso([op]);
    assert.match(mensagem, /“.+?”/u, op);
    assert.equal(mensagem.includes('assembleias'), op === 'visao_geral');
    assert.equal(mensagem.includes('Seu cadastro'), op === 'meu_cadastro');
    assert.equal(mensagem, apresentarAcesso([op, op]));
  }
});
