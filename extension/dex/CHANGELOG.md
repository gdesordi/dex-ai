# Changelog

Todas as mudanças relevantes da extensão Dex serão documentadas neste arquivo.

O formato segue o padrão Keep a Changelog e o projeto utiliza Versionamento
Semântico.

## [Não publicado]

## [3.5.2] - 2026-12

### Corrigido

- Tree View distingue habilitação de sucesso da sincronização; informa falhas, avisos, conflitos e cache anterior, preservando o último resultado por fonte e destino (#58).

## [3.5.1] - 2026-12

### Corrigido

- Explicita o schema obrigatório de Agent Plugins na documentação e identifica a causa de manifestos inválidos (#56).

## [3.5.0] - 2026-12

### Adicionado

- Importação de catálogo pessoal de fontes por arquivo JSON, com validação, confirmação e seleção global/local (#53).

## [3.4.2] - 2026-12

### Adicionado

- Gates automatizados de segurança, cobertura, validação do catálogo e consistência de manifesto, traduções e versão no CI (#41).

## [3.4.1] - 2026-12

### Modificado

- Git local passa a ser o provider padrão para todas as fontes, inclusive GitHub. A API pública fica disponível apenas com `provider: github` explícito.

### Corrigido

- Diferencia limites primário e secundário do GitHub de falhas de acesso, respeita os prazos de nova tentativa e reduz consultas redundantes.
- Informa verificações incompletas e permite retomar a sincronização da fonte cadastrada sem adicioná-la novamente (#37).

## [3.4.0] - 2026-12

### Adicionado

- Importação de Agent Plugins por `pluginPath`, com descoberta de skills, steering e MCP no Kiro.

- Fontes Git privadas e Azure Repos, com provider Git genérico e autenticação local.
- Proteção de artefatos locais por manifesto e hashes de conteúdo.
- Distribuição de instruções e MCP para Kiro, com composição por servidor e preservação de configurações locais.

## [3.3.3] - 2026-12

### Corrigido

- A validação de versão em PRs ignora alterações fora da extensão e mudanças isoladas em `extension/dex/default-sources.json`.

## [3.3.2] - 2026-12-16

### Adicionado

- O pipeline exige aumento da versão da extensão em PRs para a main.

### Modificado

- As actions do pipeline de publicação usam versões com runtime Node.js 24.

## [3.3.1] - 2026-12-16

### Modificado

- O desenvolvimento e os pipelines da extensão usam Node.js 24, definido em `.nvmrc`.

## [3.2.1] - 2026-11-30

### Modificado

- O comando `npm run check` da extensão também executa os testes automatizados.
- A verificação de atualizações na inicialização registra o resultado sem notificar quando todas as fontes estão atualizadas.

## [3.2.0] - 2026-11-27

### Adicionado

- Escolha entre instalar fontes no workspace ou globalmente, com configurações
  independentes e verificação de atualizações para ambos os destinos.
- Notificações de atualização permitem sincronizar a fonte ou ignorar seu commit
  por workspace e configuração.
- A execução dos testes da extensão exibe um relatório de cobertura.
- Comando para propagar permissões do Kiro aos workspaces sem substituir arquivos existentes.

### Modificado

- A verificação de atualizações das fontes de skills é executada na inicialização.

### Corrigido

- A fonte conhecida GCT Staging usa `ai-resources/skills` e
  `ai-resources/agents`, inclusive no fallback distribuído pela extensão.

## [3.1.0] - 2026-09-14

### Adicionado

- A extensão consulta o catálogo público `default-sources.json` na ativação para
  atualizar as fontes conhecidas sem exigir uma nova publicação. Uma lista
  embutida continua disponível quando a consulta falha ou o catálogo é inválido.

## [3.0.3] - 2026-09-14

### Adicionado

- A fonte conhecida `gct-staging` passa a disponibilizar o catálogo GCT a
  partir da branch `staging`.

## [3.0.1] - 2026-09-14

### Modificado

- A composição de agentes agora instala arquivos `.json` no Kiro e arquivos
  `.md` no Visual Studio Code e demais editores.

## [3.0.0] - 2026-09-14

### Adicionado

- A sincronização de fontes passa a baixar, atualizar e compor agentes quando
  `agentsPath` estiver configurado. A fonte GCT usa o caminho `agents`.

### Modificado

- Os dados dos repositórios padrão passaram a ficar concentrados em
  `src/default-sources.ts`, facilitando sua identificação e revisão.

## [2.5.0] - 2026-08-28

### Modificado

- O questionário de especificação passa a abrir em um webview com perguntas
  agrupadas, progresso e salvamento automático das respostas.

## [2.4.0] - 2026-08-28

### Adicionado

- A Tree View passa a oferecer botões para ativar ou desativar cada fonte.
- Os catálogos TOTVS EngPro ADVPL/TLPP e TOTVS EngPro Superpowers passam a estar
  disponíveis entre as fontes conhecidas.

### Modificado

- Fontes ativas e inativas passam a usar ícones, cores e descrições distintos
  na Tree View.

### Corrigido

- A ativação de uma fonte pela Tree View passa a sincronizá-la imediatamente,
  restaurando suas skills no workspace.
- Operações que modificam as skills passam a ser serializadas por workspace,
  evitando conflitos nas pastas temporárias durante sincronizações simultâneas.
- A sincronização de fontes passa a ignorar, com aviso no canal `Dex`,
  diretórios auxiliares sem `SKILL.md`, instalando somente skills válidas.

## [2.3.1] - 2026-08-28

### Segurança

- Dependências transitivas de desenvolvimento foram atualizadas para corrigir
  vulnerabilidades em `brace-expansion`, `fast-uri`, `js-yaml`, `linkify-it` e
  `undici`.

## [2.3.0] - 2026-08-28

### Adicionado

- Testes unitários para fontes conhecidas, comparação de revisões e resultado
  da sincronização inicial após o cadastro.

### Modificado

- A verificação de atualizações passa a usar exclusivamente o commit Git
  resolvido de cada fonte, juntamente com repositório, referência e caminho,
  sem depender de `skills/dex.json` ou de uma versão declarada pelo catálogo.
- O cadastro de fontes passa a solicitar identificador, repositório, referência
  e caminho sem exibir valores de exemplo como opções selecionáveis.
- `Dex: Adicionar fonte de skills` passa a listar catálogos conhecidos, com Dex
  como primeira opção e a fonte personalizada como última; o comando separado
  `dex.addDefaultSource` foi removido.
- O catálogo GCT (`sordi-totvs/gct-resources`, pasta `skills`) passa a estar
  disponível entre as fontes conhecidas.
- Fontes conhecidas e personalizadas passam a ser sincronizadas automaticamente
  logo após o cadastro, preservando a configuração quando a sincronização falha
  ou é cancelada.

## [2.2.0] - 2026-08-04

### Adicionado

- Indicador na barra de status com o percentual de dias úteis transcorridos no
  mês atual, atualizado diariamente e sem desconto de feriados.

## [2.1.0] - 2026-08-04

### Modificado

- Ao desativar uma fonte em `.dex/sync.json`, suas skills são removidas
  imediatamente do workspace e uma notificação informa a quantidade removida.

### Adicionado

- Comando `Dex: Responder questionário de especificação`, com descoberta em
  `.specs/dex/`, respostas e revisão por Quick Picks, persistência incremental,
  status derivado e proteção contra contratos inválidos ou incompatíveis.

## [2.0.2] - 2026-07-30

### Corrigido

- A composição das skills passa a substituir somente diretórios gerenciados
  pelas fontes configuradas, preservando skills locais ou instaladas por outros
  meios na pasta de destino.

## [2.0.1] - 2026-07-30

### Modificado

- O README da extensão passa a documentar o fluxo atual pela Tree View, a
  configuração por workspace, o cache por fonte e a composição do conteúdo da
  pasta `skills`, sem instruções do fluxo legado.

### Corrigido

- A sincronização no Kiro agora mantém `.kiro/skills` no lugar e atualiza apenas
  seu conteúdo, evitando falhas `EPERM` ao tentar renomear a pasta observada.

## [2.0.0] - 2026-07-30

### Modificado

- A ativação passa a inicializar somente a Tree View e seus observadores, sem
  consultar automaticamente o catálogo Dex no GitHub.
- O comando global da Tree View passa a se chamar `dex.syncSources`.
- Sincronizações e verificações passam a registrar no canal `Dex` cada etapa,
  commits resolvidos e causas específicas de falha no GitHub.

### Removido

- Fluxo legado de download global, cópia manual para o workspace, configuração
  em etapa única e verificação periódica do catálogo Dex.

## [1.1.3] - 2026-07-30

### Modificado

- O script `npm run publish` passa a publicar a extensão no Visual Studio
  Marketplace e no Open VSX Registry.

## [1.1.2] - 2026-07-29

### Adicionado

- Sincronização de múltiplas fontes públicas do GitHub, configuradas por
  workspace em `.dex/sync.json`, com validação de catálogos, armazenamento
  isolado e detecção de colisões entre skills.
- Tree View no Explorer para cadastrar fontes por Quick Picks, sincronizar todas
  ou apenas uma fonte, abrir repositórios e remover configurações.
- Comando para restaurar a fonte Dex padrão sem criar duplicatas nem
  sobrescrever conflitos.
- Detecção automática do Kiro, que instala skills em `.kiro/skills`, mantendo
  `.agents/skills` no Visual Studio Code.
- Testes automatizados para configuração, catálogo, ambiente e provedor GitHub.

### Modificado

- `.dex/sync.json` passa a ser criado somente quando o usuário cadastra uma
  fonte, sem alterações automáticas durante a ativação.
- Ações principais ficam em botões do header e dos itens, enquanto restaurar a
  fonte Dex e abrir a configuração ficam no menu de três pontos.
- A abertura do repositório passa a ocorrer apenas pelo botão inline, não pelo
  clique no item da Tree View.

## [1.0.0] - 2026-06-19

### Adicionado

- Verificação de atualizações do catálogo por meio do `skillsVersion` em
  `dex.json`.
- Ações para visualizar o changelog, atualizar as skills ou ignorar uma nova
  versão.
- Confirmação opcional para sincronizar o workspace após uma atualização.
- Verificação automática diária de novas versões, silenciosa quando o catálogo
  local já está atualizado.

### Removido

- Comando de diagnóstico `Dex: Abrir`.

## [0.0.1] - 2026-06-19

### Adicionado

- Download e atualização das skills do repositório Dex.
- Abertura da pasta local das skills no gerenciador de arquivos do sistema.
- Cópia das skills para `.agents/skills` no workspace.
- Configuração completa das skills em uma única operação.
- Seleção de destino para workspaces com várias raízes.
- Progresso e cancelamento durante o download.
- Localização dos comandos em inglês e português do Brasil.
- Logotipo vetorial da extensão.

### Corrigido

- Cópia recursiva dos arquivos para o workspace.
- Continuação automática da configuração sem aguardar o fechamento da
  notificação de download.
