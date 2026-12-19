# BR LIFT — API

Backend único Node.js/TypeScript + Express + PostgreSQL 16.
Web: stg-system-web. Mobile: stg-inspector-mobile. STG/Supabase e Nex são separados.

Os documentos usam a arte oficial BR LIFT, versionada em `branding` e incluída
na imagem Docker. Cabeçalhos de relatório técnico e inspeção usam versões
apropriadas para fundo escuro e impressão; não há download externo do logo.
O conteúdo técnico, assinaturas e fluxo dos documentos não mudam. Para conferir,
baixe novamente um PDF: arquivos já exportados não são modificados. A identidade
visual não requer migration nem ajustes no banco.

Conferência V0/proposta e correções de 09/10/2026:
matriz de funcionalidades, testes e limites na documentação local, fora deste repositório.
Esta revisão exige as migrations aditivas `002_schedule_periods.sql`,
`003_day_participants.sql`, `004_user_technician_invariant.sql`,
`005_inspection_signers_and_capacity.sql`, `006_workflow_improvements.sql` e
`007_inspection_equipment_identity.sql`, sem
reset nem recriação do login. No ambiente local, pare a API, execute
`npm run db:migrate` e reinicie a API com o web atualizado. No Compose de
produção, a API aplica a migration ao iniciar. Esta revisão atualiza API e web;
o contrato 4 é mantido. Clientes sem suporte à nova revisão continuam operando
registros legados, mas não podem sobrescrever registros já salvos pelo novo web.

`service_order_day_periods` guarda cada período do dia em colunas relacionais
(tipo, início, fim e pausa em minutos), com FK para `service_order_days`.
A migration copia os períodos antigos e mantém as colunas históricas. Horímetros
antigos dos dias são preservados no banco, mas não são mais editados no cronograma
nem exibidos no resumo/PDF; o atendimento continua tendo suas leituras de equipamento.

O cronograma aceita observações por dia e a seleção de quem trabalhou entre os
profissionais da equipe. `service_order_day_participants` registra presença,
leituras de KM e referências de mesmo horário/carro; `service_order_participant_periods`
registra os períodos individuais (sem JSON). Horários compartilhados acompanham
a referência; cada pessoa presente soma suas horas, enquanto caronas não duplicam
KM. Desmarcar “Mesmo horário” restaura os horários próprios, ou copia os da referência
se ainda não houver horários próprios. Ausentes não entram nos totais. Finalizar um
dia informado exige ao menos um participante e horários completos dos presentes.
Dias antigos permanecem intactos: ao editar, seus horários são atribuídos apenas
ao primeiro técnico, sem inventar presença para o restante da equipe. Retirar um
profissional da equipe exige revisar quem trabalhou nos dias afetados.

No relatório e na inspeção, cada período pertence a uma única data e termina até
23:59. Um fim anterior ao início é inválido; a continuação após meia-noite deve
ser preenchida em outro dia do cronograma, a partir de 00:00. A regra é validada
também pela API e não altera automaticamente registros antigos.

## Desenvolvimento: somente o banco no Docker

Revisão de publicação/segredos: [SECURITY.md](SECURITY.md).

Use Node 22.12+ ou 24, npm e Docker. Confira com `node -v`.
Na pasta stg-inspector-api, na primeira configuração:

    cp -n .env.example .env
    npm ci
    docker compose up -d postgres
    npm run db:migrate
    npm run create:admin
    npm run dev

Se a API Docker estiver ligada, pare somente ela com `docker compose stop api`.
Não execute as duas APIs na porta 3333 ao mesmo tempo.

`create:admin` pede e-mail, nome e senha oculta (mínimo 10 caracteres).
Não existe senha padrão nem seed de clientes, técnicos ou equipamentos. Só os
perfis **Técnico** e **Técnico + ADM** exigem CPF e geram/vinculam cadastro técnico.
No web, quem administra contas usa **Cadastros**. O administrador puro mantém
acesso à gestão, mas não é listado como técnico. A migration desativa apenas o
cadastro técnico vinculado a administradores puros; preserva usuários, sessões
e histórico. Quem também atua em campo deve receber **Técnico + ADM**.
Usuários não administradores editam os próprios nome, CPF, e-mail e senha por
`GET/PUT /api/profile`, confirmando a senha atual. O endpoint não aceita mudança
de perfil de acesso; a listagem e edição de outros usuários continuam
exclusivas dos admins.
As rotas de atendimentos, inspeções, documentos e fotos vinculadas respeitam o
cadastro técnico ligado ao login: técnicos veem e alteram apenas registros da
própria equipe, inclusive auxiliares (atendimentos), ou em que realizaram/aprovaram
a vistoria (inspeções); admins mantêm visão total. Um técnico pode criar um
registro para outros profissionais. Após salvar, se não estiver vinculado à equipe,
não poderá mais consultar ou editar esse registro. Os selecionados passam a vê-lo
desde o primeiro rascunho salvo, sem depender de finalização ou presença no dia.

Única exceção, somente leitura: ao escolher um equipamento no atendimento, todo
usuário vê o último atendimento **finalizado** daquela máquina (número, data e
pendências, em `lastReports` de `/catalog/equipment`) e pode baixar o PDF dele,
mesmo fora da equipe. A listagem informa os dois mais recentes para que o próprio
formulário aberto nunca apareça como o último. Consultar ou editar o registro,
baixar atendimentos anteriores e ver rascunhos continuam restritos à equipe.

`GET /api/reports` e `/api/inspections` aceitam os filtros da tela e paginação:
`limit` (até 200), `sort` (`newest` ou `oldest`) e `cursor`, que é o `nextCursor`
da página anterior. A primeira página traz também `totals` por status. Sem `limit`
a resposta continua sendo a lista completa, da qual os APKs já instalados dependem.

Fotos de até 25 MB e 64 megapixels chegam sem compressão prévia; a API é quem as
reduz, uma única vez, para 3200 px. O limite de corpo do Caddy (`deploy/Caddyfile`)
e o do Express em `/api/media` acompanham esse valor. O navegador pode guardar
cada foto por uma semana, inclusive de quem perder o acesso nesse período.
O APK a partir do build 11 já envia a foto em 3200 px, para subir mais rápido.
No PDF e no DOCX entra uma cópia de até 1600 px, do mesmo tamanho na página; a
foto guardada não muda.

`sync_receipts` reconhece reenvios do mesmo salvamento. Após 30 dias a API apaga
a cópia da resposta, que é quase todo o espaço, e mantém a identificação do envio.

Documentos (PDF/DOCX) não aplicam regras de preenchimento: elas valem só ao
finalizar. O download confere permissão e o formato dos dados salvos. Rascunho
sai identificado; um registro finalizado antes de uma regra nova sai com os dados
salvos e, se o cronograma não fechar, com "Totais não calculados".

Em clientes, veículos, equipamentos, peças e locadoras, técnicos podem criar e
editar somente o último cadastro que eles próprios criaram **de cada tipo**;
não podem excluir. Criar o próximo revoga a edição do anterior; editar não muda
a ordem e excluir o último como ADM não libera o penúltimo. A auditoria existente
identifica o criador, sem inferir autoria por nome ou por uso em relatórios.
Sem auditoria de criação, somente ADM edita. A API revalida essa regra a cada
gravação, inclusive reenvios e requisições concorrentes. ADM e Técnico + ADM
mantêm o gerenciamento completo desses cadastros.

No web, seletores de técnicos/profissionais/aprovadores servem apenas para seleção:
cadastro e edição ficam na aba **Cadastros**. A API de catálogo técnico legada é
mantida para compatibilidade, mas somente administradores podem gravar nela.
A migration `010_catalog_creation_access.sql` cria apenas um índice na auditoria;
não altera cadastros, CPFs, vínculos ou perfis, nem exige correção manual de dados.
Não reutilize uma senha já publicada em conversa.

No dia a dia:

    docker compose up -d postgres
    npm run dev

Enquanto o PostgreSQL estiver ligado, pode encerrar e executar somente
`npm run dev` quantas vezes quiser. O código é recarregado automaticamente.
Migrations só são necessárias quando o schema mudar; não resetam o banco.

- API: http://localhost:3333/health
- PostgreSQL: localhost:5440; banco/usuário brlift.
- DATABASE_URL na .env deve apontar para localhost:5440 fora do Docker.
- Senha brlift_local do exemplo é APENAS de desenvolvimento.
- Web autorizado por padrão: http://localhost:5174.
- CORS_ALLOW_ALL_ORIGINS=false (padrão) limita o acesso a WEB_ORIGIN, que aceita
  origens separadas por vírgula. true serve somente a testes locais e é recusado
  em produção. Produção exige origens HTTPS explícitas.
- TRUST_PROXY=0 no acesso direto local; o Compose de produção usa 1 para o
  único proxy Caddy, sem publicar a porta da API. Não confie em proxies arbitrários.
- PDF de inspeção precisa de LibreOffice instalado e SOFFICE_PATH configurado.
  PDF de atendimento e DOCX não precisam do LibreOffice.

## Abrir web e Android

Em outro terminal, na pasta stg-system-web:

    npm ci
    npm run dev

Abra http://localhost:5174. Entre com o login criado. Em Novo atendimento ou
Nova inspeção, crie cliente e equipamento no próprio formulário; usuários técnicos
são cadastrados por um administrador na aba Cadastros.
Para testar tudo, preencha, fotografe, assine, finalize e gere o PDF.

Na pasta stg-inspector-mobile:

    npm ci
    cp -n .env.example .env
    npm start

EXPO_PUBLIC_API_URL: http://10.0.2.2:3333/api no emulador Android; no celular,
http://IP-DO-COMPUTADOR:3333/api. Primeiro login requer internet.
Consulte o README mobile para development build, Expo Go e APK.

## Modelo relacional novo

SQL: `database/*.sql`, aplicadas em ordem; a pasta é a fonte do modelo atual.

Clientes, técnicos, equipamentos, peças, atendimentos, equipe, serviços,
peças usadas/solicitadas, cronograma, inspeções, respostas e arquivos têm
tabelas próprias com chaves estrangeiras. Ausência, zero e N/A são distintos.
Não existem tabelas genéricas catalog/records.

JSONB aparece em três lugares: auditoria, recibos de sincronização e
`working_copy`, a cópia de trabalho do registro. Salvar como está aceita
formulário incompleto, que não caberia nas colunas com constraints; por isso o
conteúdo fica em `working_copy` até o registro passar pela validação. Enquanto
ela existe, é a versão válida: leitura, filtros e totais usam a cópia, não as
colunas.

Qualquer profissional da equipe pode ser Técnico ou Auxiliar, inclusive o
primeiro. O filtro considera a equipe inteira. Nome e CPF/CNPJ de cliente
e profissionais são sempre os do cadastro atual, por ID, inclusive em registros
finalizados (as colunas com o valor da época continuam gravadas, mas não são
exibidas). Equipamento, veículo e peças mantêm os dados do momento da gravação. KM e horímetros pertencem ao atendimento, nunca ao cadastro
permanente do equipamento.

Web e mobile gravam com `overwrite`: a última gravação prevalece, mesmo que
outra pessoa tenha salvo no intervalo. A versão substituída não é mesclada.
Sem `overwrite`, uma versão desatualizada recebe 409 `RECORD_VERSION_CONFLICT`.
Nos formulários atuais, o cronograma registra KM inicial e final por período
(valor, inclusive zero, ou N/A). Leituras diárias antigas continuam disponíveis
como histórico. O cronograma da inspeção é individual. Horímetros ficam em
Equipamento. Início de preenchimento, primeiro salvamento e última atualização
são registrados no servidor. Assinaturas novas registram nome e instante no
servidor, separadamente por signatário.
O checklist oficial está no código e suas 141 respostas são linhas da inspeção.
Na inspeção, capacidade nominal pertence ao cadastro do equipamento; o resultado
é Aprovada ou Rejeitada, e o documento traz assinaturas separadas do técnico e
do cliente. A migration 005 preserva assinaturas antigas e aproveita a última
capacidade registrada em cada equipamento para iniciar seu cadastro.
O modelo de inspeção inclui cliente/CNPJ, marca, placa e frota separadas,
totais líquidos por dia e do cronograma e todos os registros fotográficos
complementares. Não imprime CPFs nem o título repetido do tipo do equipamento.
A migration 007 adiciona os identificadores ao snapshot da inspeção, sem reset.
Inspeções antigas sem dados separados mantêm a placa/frota histórica combinada;
não são preenchidas a partir de um cadastro que pode ter mudado depois.

### Reset local explícito — APAGA os dados

Não é inicialização diária. A mudança aprovada parte de banco vazio, sem
importar dados STG. O migrador se recusa a executar sobre catalog/records antigos.

1. Pare a API local com Ctrl+C; no Docker, use docker compose stop api.
2. Com o banco ligado, execute SOMENTE quando quiser apagar a BR LIFT:

       node scripts/reset-local-db.mjs brlift --confirm-delete
       npm run db:migrate
       npm run create:admin
       npm run dev

O script aceita APENAS brlift/brlift_test do Compose local BR LIFT em 5440.
Faz dump custom, valida com pg_restore e copia arquivos locais e do contêiner
da API existente antes de apagar brlift. Backup: pasta irmã .brlift-backups;
trate-o como privado. Em falha de backup, não apaga o banco.
Não serve para produção. Não use docker compose down -v.

Após reset, recrie o admin e recarregue o web. Atualize os três projetos juntos.
Clientes antigos não podem gravar. No mobile, novo login detecta a troca de
banco e pede “Arquivar e começar”. Formulários e imagens antigos ficam preservados
localmente, mas não são enviados ao banco novo. Não desinstale o app.
A recuperação desse arquivo lógico é técnica/manual; não existe tela de importação.

## Alternativa: banco e API no Docker

    cp -n .env.example .env
    docker compose --profile app up -d --build
    docker compose exec api node dist/server/create-user.js

LibreOffice vem na imagem. Docker aplica migrations e inicia a API.
Após alterar a API nesse modo, reconstrua com --build.
Não reutilize uma imagem antiga com o schema novo.

## Testes

    npm run build
    npm test

npm test executa unitários sem tocar no banco da .env.
Integração exige brlift_test (guardas impedem usar brlift):

    docker compose exec postgres createdb -U brlift brlift_test
    DATABASE_URL=postgresql://brlift:brlift_local@localhost:5440/brlift_test TEST_PDF=1 npm run test:integration

createdb só uma vez. Se brlift_test tiver schema legado, use o reset acima com
brlift_test, não brlift. Configure SOFFICE_PATH. QA vai para tests-output/.

E2E com Chrome instalado e web na pasta irmã:

    DATABASE_URL=postgresql://brlift:brlift_local@localhost:5440/brlift_test E2E_CHROME_CHANNEL=chrome npm run test:e2e

Alternativa: Chromium do Playwright. WEB_REPO altera o diretório web.
QA nunca cria usuários no banco de uso.

O GitHub Actions (.github/workflows/ci.yml) roda build, testes, integração num
PostgreSQL próprio e a checagem de segredos a cada push na main e em pull requests.

## Contratos compartilhados

As regras e tipos usados pelos três projetos ficam em contracts/. Web e mobile
recebem cópias idênticas (stg-system-web/src/contracts e
stg-inspector-mobile/src/contracts/shared); edite só aqui e copie com:

    npm run contracts:sync

`npm run contracts:check` acusa cópia divergente sem alterar nada. Os dois
comandos esperam os repositórios irmãos na mesma pasta e ignoram os ausentes.

## Usuários e operação

    USER_ROLE=technician npm run create:user
    USER_ROLE=technician_admin npm run create:user

O CPF é solicitado somente para perfis técnicos. `USER_CPF` e `USER_NAME` podem
ser informados pelo ambiente. Reexecutar `create:admin`/`create:user` com o mesmo
e-mail redefine senha/perfil e atualiza o vínculo técnico; revoga sessões.
Faça conscientemente.

## Atualização de APK Android

O endpoint público `GET /api/mobile/update` retorna a política, não recebe
credenciais e não consulta nem altera o banco. Sem política, retorna
`{"policy":null}` e a atualização fica desativada.

Na VPS, publique primeiro o APK assinado. Em `.env.production`, ajuste
`MOBILE_ANDROID_UPDATE_POLICY` e recrie apenas a API com o Compose de produção.
Use o link HTTPS do artefato do Expo (`https://expo.dev/artifacts/eas/...`) ou
um APK servido pelo BR LIFT em `https://admin.brlift.com.br/updates/...`.
O arquivo precisa estar disponível no navegador dos técnicos.

Exemplos para anunciar um APK futuro de build 3, em três modos (escolha uma linha):

```dotenv
# Sugestão dispensável
MOBILE_ANDROID_UPDATE_POLICY='{"latest":3,"version":"1.2.0","downloadUrl":"https://expo.dev/artifacts/eas/EXEMPLO.apk"}'
# Obriga atualizar o aplicativo inteiro abaixo do build 3
MOBILE_ANDROID_UPDATE_POLICY='{"latest":3,"minimum":3,"version":"1.2.0","downloadUrl":"https://expo.dev/artifacts/eas/EXEMPLO.apk"}'
# Obriga só nas funções listadas abaixo do build 3
MOBILE_ANDROID_UPDATE_POLICY='{"latest":3,"features":{"pdf":3,"finalize":3,"registrations":3},"version":"1.2.0","downloadUrl":"https://expo.dev/artifacts/eas/EXEMPLO.apk"}'
```

Troque o URL de exemplo pelo link real e remova de `features` as funções que
devem continuar livres. `message` é um texto opcional de até 240 caracteres.
No Android 1.2.1 (build 4) em diante, a sugestão ao abrir também aparece
quando existe um bloqueio por função. O bloqueio geral tem prioridade.
API e mobile ignoram chaves de função desconhecidas mantendo as demais regras;
para ativar uma nova função de fato, implemente a chave nos dois lados.
Para liberar novamente, deixe a variável vazia e recrie a API. Não é necessário
gerar outro APK para mudar a política. APKs anteriores ao suporte a atualizações
e clientes web não enviam o identificador de build e não são bloqueados.

No diretório da API na VPS, depois de editar o arquivo de ambiente:

```sh
docker compose --env-file .env.production -f compose.production.yml up -d --no-deps --wait api
```

## Piloto na VPS Hostinger: 1 vCPU, 4 GB RAM e 50 GB

Use `compose.production.yml` com PostgreSQL e arquivos nos volumes locais da VPS.
O piloto não exige armazenamento externo, conta Google ou rotina de backup.
Fotos e assinaturas ficam privadas e são lidas somente pela API autenticada.
Os PDFs são gerados sob demanda e ficam em cache no mesmo volume; a API apaga os
que passaram 30 dias sem uso, e eles são gerados de novo quando pedidos.

O Compose limita API/LibreOffice a 1536 MiB, PostgreSQL a 768 MiB e web/Caddy
a 128 MiB cada. São tetos, não memória reservada. A API processa um documento
e um upload por vez, usa cinco conexões PostgreSQL e limita o cache de imagens.
Se já houver processamento em andamento, responde 429 para tentar novamente,
sem manter uma fila ilimitada de fotos/PDFs na memória. Logs têm rotação.
As variáveis `DOCUMENT_CONCURRENCY` e `MEDIA_UPLOAD_CONCURRENCY` aceitam 1–4
no uso fora do Compose; na VPS piloto ambos ficam em 1.

Inicialização, domínio, administrador, atualização e validação:
[deploy/PRODUCTION.md](deploy/PRODUCTION.md).
Atualização em segundo plano com painel ao vivo, resumo final e log completo:
[instalar e usar brlift-deploy](deploy/AUTOMATED-DEPLOY.md).
Validação isolada da ferramenta: `npm run test:deploy` (exige Docker local).
O adaptador GCS anterior permanece opcional e inativo no modo `local/local`;
[deploy/STORAGE.md](deploy/STORAGE.md) documenta uma migração futura, fora deste piloto.
Não use a senha do banco de desenvolvimento em produção.
O código histórico foi arquivado fora deste repositório e não entra no build/deploy.

### Usuários e profissionais

O seletor de técnicos é uma projeção dos usuários com perfil técnico e vínculo
único em `technicians.user_id`. Nome e CPF são os atuais, por ID, inclusive nos
relatórios e inspeções anteriores; o histórico de códigos de peças permanece.
O cadastro rápido de nome/CPF cria um usuário básico, sem e-mail nem senha e sem
acesso ao login. Um administrador pode editar esse usuário em Cadastros para
definir e-mail e senha inicial e liberar seu acesso.

Migrations novas alteram somente estrutura, constraints e índices: não criam,
unificam ou corrigem cadastros existentes. Migrations históricas já aplicadas não
são reescritas. Operações normais da aplicação continuam criando/editando usuários
quando o operador solicita; isso não é uma correção automática de dados antigos.

A `009_unified_professionals.sql` contém apenas DDL: permite usuários sem login,
exige vínculo de usuário para cada técnico e mantém e-mail/senha consistentes.
Não contém verificações procedurais nem correções de dados. Antes de aplicar o
`NOT NULL`, o operador deve corrigir manualmente os técnicos sem usuário.
Nenhum usuário é inventado e nenhum CPF é escolhido pela migration.
Correções de dados antigos são executadas manualmente pelo operador, antes da
migration, sem scripts de correção no startup ou deploy. Ao unificar cadastros,
preserve o usuário existente, seu perfil, credenciais e CPF do técnico já vinculado.
Não resete o banco. Em desenvolvimento, após a correção manual, execute
`npm run db:migrate`; em produção, publique com `brlift-deploy`.
