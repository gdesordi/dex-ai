# Changelog

Todas as mudanças relevantes do projeto Dex AI serão documentadas neste arquivo.

O formato segue o padrão Keep a Changelog. As versões abaixo anteriores à
adoção deste changelog global registram entregas do catálogo de skills e são
mantidas como histórico.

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

- A validação de versão em PRs ignora alterações fora da extensão e mudanças
  isoladas em `extension/dex/default-sources.json`.

## [3.3.2] - 2026-12

### Adicionado

- O pipeline exige que PRs para a main aumentem a versão da extensão.

### Modificado

- As actions do pipeline da extensão usam versões com runtime Node.js 24.

## [3.3.1] - 2026-12

### Modificado

- O desenvolvimento e os pipelines da extensão usam Node.js 24, definido em `.nvmrc`.

## [3.3.0] - 2026-12

### Adicionado

- Fluxo de validação em PRs e publicação da extensão nas duas lojas após aumento de versão na main.

### Modificado

- Questionários Dex são mantidos apenas no JSON, preservando respostas por ID (#28).
- A execução solicitada de uma fase ou do plano inteiro atualiza o checklist,
  continua o trabalho independente e registra bloqueios sem simular conclusão
  (#29, #30).

## [3.2.1] - 2026-11

### Modificado

- O comando `npm run check` da extensão também executa os testes automatizados.
- A skill `node-app-ghcr` usa `npm run publish` para enviar a tag e oferece gates de validação no workflow.
- A verificação automática de atualizações registra no output quando as fontes estão atualizadas, sem exibir notificação.

## [3.2.0] - 2026-11

### Adicionado

- Instalação de fontes de skills no workspace ou na pasta global do usuário,
  com verificação de atualizações para ambos os escopos.
- Notificações de atualização das fontes permitem sincronizar ou ignorar um
  commit específico por workspace e fonte.
- Skill `node-project-standards` para inicializar ou padronizar projetos Node.js
  com documentação, qualidade, cobertura e gates de CI e publicação, com
  referências por tema e preservação das ferramentas existentes.
- A execução dos testes da extensão exibe um relatório de cobertura.
- Comando para propagar permissões do Kiro aos workspaces sem substituir arquivos existentes.
- A skill `node-app-ghcr` exige imagens multi-plataforma para `linux/amd64` e
  `linux/arm64`, sob a mesma tag no GHCR.
- Skill `node-app-ghcr` para configurar publicação de aplicações com `package.json`,
  incluindo APIs e front-ends Angular e React,
  no GHCR por tags validadas contra a versão do manifesto, incluindo um script
  npm para criar e enviar somente a tag da versão.

### Modificado

- A extensão verifica atualizações das fontes de skills na inicialização.
- A skill `pr-text` passa a exigir títulos e descrições de PR factuais, com
  verbos no presente do indicativo e revisão do tom antes da entrega.

### Corrigido

- A skill `node-app-ghcr` passa a exigir `push: true` e preparação de QEMU ou
  alternativa verificada para publicar as duas arquiteturas. Versões estáveis
  passam a promover o digest publicado para `latest`, com serialização e
  comparação SemVer para impedir regressões causadas por builds fora de ordem.
- A fonte conhecida GCT Staging usa `ai-resources/skills` e
  `ai-resources/agents`, inclusive no fallback distribuído pela extensão.

## [3.1.0] - 2026-09

### Adicionado

- A extensão Dex passa a carregar, na ativação, o catálogo público de fontes
  conhecidas para atualizar o seletor sem nova publicação, com fallback embutido
  validado para uso offline ou em caso de falha.

## [3.0.3] - 2026-09

### Adicionado

- A extensão oferece a fonte conhecida `gct-staging`, equivalente à GCT e
  sincronizada a partir da branch `staging`.

## [3.0.2] - 2026-09

### Modificado

- A skill `pr-text` passa a gerar mensagens de commit em português do Brasil no
  padrão Conventional Commits e diferencia esse texto da descrição de pull
  request.

## [3.0.1] - 2026-09

### Modificado

- A extensão Dex seleciona agentes `.json` para o Kiro e `.md` para o Visual
  Studio Code e demais editores.

## [3.0.0] - 2026-09

### Adicionado

- A skill `dex-init` garante a documentação básica de projetos, incluindo
  instruções em `AGENTS.md`, README e changelog no padrão mensal `YYYY-MM`.
- A skill `pr-text` gera textos de pull request em Markdown a partir do diff da
  branch atual contra `master` ou `main`, incluindo resumo simples para check-in
  no TFS e prefixo JIRA no título quando houver arquivos `.prw` ou `.tlpp`.
- A extensão passa a baixar, atualizar e compor agentes configurados em
  `agentsPath`; a fonte padrão GCT usa o caminho `agents`.

### Modificado

- Os dados dos repositórios padrão da extensão passaram a ficar concentrados em
  `extension/dex/src/default-sources.ts`, facilitando sua identificação e
  revisão.

## [2.5.0] - 2026-08

### Modificado

- A extensão passa a responder questionários de especificação em um webview
  com visão completa, progresso e salvamento automático.

## [2.4.0] - 2026-08

### Adicionado

- A extensão passa a permitir ativar e desativar fontes diretamente pela Tree
  View, com identificação visual diferente para cada estado.
- O seletor de fontes conhecidas passa a oferecer os catálogos TOTVS EngPro
  ADVPL/TLPP e TOTVS EngPro Superpowers.

### Corrigido

- A ativação de uma fonte pela Tree View passa a restaurar suas skills por meio
  de uma sincronização imediata.
- Sincronizações simultâneas deixam de disputar as pastas temporárias usadas na
  composição das skills do workspace.
- A extensão passa a ignorar, com aviso no canal `Dex`, diretórios auxiliares
  sem `SKILL.md` em fontes de skills, sem impedir a instalação das skills válidas.

## [2.3.1] - 2026-08

### Segurança

- Dependências transitivas das ferramentas da extensão foram atualizadas para
  corrigir vulnerabilidades em `brace-expansion`, `fast-uri`, `js-yaml`,
  `linkify-it` e `undici`.

## [2.3.0] - 2026-08

### Adicionado

- O seletor de fontes conhecidas passa a oferecer o catálogo GCT e sincroniza
  automaticamente fontes conhecidas ou personalizadas após o cadastro.
- Testes unitários passam a cobrir fontes conhecidas, comparação de revisões e
  o resultado da sincronização inicial após o cadastro.

### Modificado

- A verificação de atualizações das fontes passa a comparar o commit Git remoto
  com o commit armazenado, considerando também repositório, referência e caminho.
- O cadastro de fontes passa a listar catálogos conhecidos antes da opção
  personalizada, sem apresentar valores de exemplo como opções selecionáveis.
- O changelog deixa de pertencer exclusivamente ao catálogo de skills, passa
  para a raiz do repositório e passa a registrar mudanças de todo o projeto.

### Removido

- O manifesto `skills/dex.json`, o campo `skillsVersion` e o comando separado
  `dex.addDefaultSource` foram removidos.

## [3.1.2] - 2026-08

### Corrigido

- `dex-spec-manage` passa a importar automaticamente para o Markdown as
  respostas existentes no JSON antes de avaliar pendências ou prosseguir com
  consolidação, planejamento de tarefas ou implementação.

## [3.1.1] - 2026-08

### Corrigido

- `dex-spec-manage` e `dex-spec-plan` passam a rejeitar explicitamente qualquer
  artefato de especificação fora de `.specs/dex/`, inclusive briefings indicados
  por caminho, evitando importação ou descoberta acidental em `specs/` e outros
  diretórios.

## [3.1.0] - 2026-08

### Adicionado

- `dex-spec-manage` passa a manter uma representação JSON versionada dos
  questionários, preservar respostas por ID, calcular o estado do preenchimento
  e importar respostas da extensão Dex para o Markdown com detecção de
  conflitos.

## [3.0.0] - 2026-08

### Modificado

- `dex-spec-manage` passa a criar e preservar o briefing inicial antes de
  selecionar a operação adequada ao estado da feature.
- Quando nome e briefing já estão definidos, `dex-spec-manage` cria a estrutura
  inicial e começa o refinamento no mesmo turno, sem aguardar nova interação.
- `dex-spec-plan` passa a encaminhar também features ainda não iniciadas para
  `dex-spec-manage`.

### Removido

- `dex-spec-create`, incorporada integralmente a `dex-spec-manage`.

## [2.0.0] - 2026-08

### Modificado

- As skills `spec-create`, `spec-manage` e `spec-plan` passam a se chamar,
  respectivamente, `dex-spec-create`, `dex-spec-manage` e `dex-spec-plan`.
- As três skills passam a gerenciar specs exclusivamente em `.specs/dex/`, sem
  ler nem escrever artefatos de especificação mantidos em outros caminhos.
- `.specs/dex/readme.md` passa a declarar a propriedade exclusiva desse
  diretório e é criado automaticamente quando estiver ausente.

## [1.3.0] - 2026-06

### Modificado

- `node-version-bump` passa a promover e resumir as alterações registradas em
  `[Não publicado]` na seção da nova versão, preservando categorias e evitando
  notas sem suporte.

## [1.2.0] - 2026-06

### Adicionado

- `spec-manage`: refinamento, consolidação inicial e atualização posterior de
  especificações em um único fluxo orientado pelo estado dos artefatos.

### Modificado

- `spec-create` e `spec-plan` passam a encaminhar refinamentos e mudanças de
  especificação para `spec-manage`.
- Alterações em uma especificação com plano existente passam a avisar que o
  plano pode precisar de reconciliação por `spec-plan`.

### Removido

- `spec-refinement` e `spec-update`, substituídas por `spec-manage`.

## [1.1.0] - 2026-06

### Adicionado

- `spec-plan`: criação de planos de implementação divididos em fases a partir
  de especificações consolidadas.

### Modificado

- Skills `spec-*` passam a criar `specs/readme.md` a partir do template
  distribuído quando a pasta de especificações ainda não possuir esse arquivo.

## [1.0.0] - 2026-06

### Adicionado

- `spec-create`: criação da estrutura inicial de uma feature a partir de nome e
  briefing.
- `spec-refinement`: refinamento de briefings em questionários de decisão e
  especificações implementáveis.
- `spec-update`: atualização de especificações consolidadas após mudanças de
  requisitos, decisões ou implementação.
