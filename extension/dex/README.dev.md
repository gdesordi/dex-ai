# Desenvolvimento da extensão Dex

Este documento reúne as informações necessárias para desenvolver e depurar a
extensão. A documentação voltada ao usuário está no `README.md`.

## Pré-requisitos

- Visual Studio Code 1.95 ou superior
- Git instalado e disponível no PATH do editor para o provider padrão.
- Node.js 24 e npm; a versão está indicada no `.nvmrc` da raiz do repositório.

## Preparação

Na pasta `extension/dex`, instale as dependências:

```sh
npm install
```

## Debug

Abra a raiz do repositório no Visual Studio Code e pressione `F5`. A tarefa
`build: dex` compila o TypeScript e abre uma nova janela Extension Development
Host com a extensão carregada.

Também é possível abrir apenas `extension/dex` e usar a configuração de debug
local dessa pasta.

## Scripts

- `npm run compile`: compila `src` para `out` e gera source maps.
- `npm run watch`: recompila automaticamente durante o desenvolvimento.
- `npm run check`: valida tipos, testes com cobertura obrigatória, catálogo real e consistência.
- `npm test`: compila e executa os testes automatizados.
- `npm run test:coverage`: inclui todo o código de produção, exige 80% em cada
  métrica e gera HTML/LCOV em `coverage/`; testes e interfaces sem runtime são
  excluídos. Os módulos não carregados pelos testes entram com cobertura zero.
- `npm run validate:catalog` (após compilar) e `npm run validate:consistency`:
  verificam recursos do catálogo, fontes conhecidas, manifesto, comandos,
  traduções, versão do lockfile e changelog sem rede.
- `npm run audit:security`: auditoria de segurança de todas as dependências;
  requer rede; bloqueia altas/críticas e informa moderadas. Consulte
  [SECURITY.dev.md](SECURITY.dev.md).
- `npm run vscode:prepublish`: prepara a extensão para empacotamento.
- `npm run package`: compila e gera o arquivo `.vsix` da versão atual.
- `npm run publish`: publica a versão atual no Visual Studio Marketplace e, em
  seguida, no Open VSX Registry; exige autenticação com `vsce login <publisher>`
  ou `VSCE_PAT` para o Marketplace e `OVSX_PAT` para o Open VSX.

## Estrutura

- `src/extension.ts`: ativação e registro dos comandos.
- `src/sync-types.ts`: contratos da configuração e dos estados de fontes.
- `src/sync-config.ts`: parsing e validação de `.dex/sync.json`.
- `src/default-sources.ts`: fallback distribuído das fontes conhecidas.
- `src/remote-known-sources.ts`: consulta e validação do catálogo remoto de
  fontes conhecidas.
- `src/workspace-config.ts`: leitura, escrita e observação da configuração por
  workspace.
- `src/github-source.ts`: resolução e download de fontes públicas do GitHub.
- `src/catalog-validator.ts`: validação das skills e de seus frontmatters.
- `src/source-storage.ts`: armazenamento isolado e transacional por fonte.
- `src/agent-plugin.ts`: validação do manifesto e importação dos componentes Agent Plugins, sem runtime.
- `src/source-service.ts`: sincronização em lote e composição do workspace.
- `src/sources-tree.ts`: provider da Tree View de fontes.
- `src/spec-questionnaire.ts`: contrato, parsing, serialização, status e
  ordenação dos questionários de especificação.
- `src/spec-questionnaire-command.ts`: descoberta no workspace, Quick Picks e
  persistência incremental das respostas.
- `src/time-progress.ts`: cálculo e formatação do indicador de dias úteis do
  mês na barra de status.
- `src/test/`: testes executados pelo test runner nativo do Node.js.
- `media/`: recursos visuais da extensão.
- `package.json`: manifesto, comandos e scripts.
- `package.nls.json`: textos padrão em inglês.
- `package.nls.pt-br.json`: textos em português do Brasil.
- `default-sources.json`: catálogo público consultado na ativação.
- `.vscode/`: tarefas e configuração do Extension Host.
- `out/`: JavaScript gerado pela compilação; não deve ser versionado.

## Armazenamento das skills

Cada fonte sincronizada mantém uma cópia isolada em `context.globalStorageUri`,
separada por workspace e identificador. O `SourceService` compõe as fontes
habilitadas em `.agents/skills` no VS Code ou `.kiro/skills` no Kiro. A decisão
do destino fica centralizada em `src/environment.ts` e considera
`vscode.env.appName` e `vscode.env.uriScheme`.
O escopo global usa uma configuração separada no armazenamento da extensão e
compõe skills em `~/.agents/skills` ou `~/.kiro/skills`. O registro de itens
globais gerenciados impede a substituição de itens externos; as revisões só são
registradas como instaladas após a composição.

O metadata de cada fonte registra repositório, referência, caminho e commit Git
resolvido. A verificação de atualizações repete a resolução remota para qualquer
fonte configurada e compara esses dados, sem exigir arquivo de versão dentro do
catálogo.
Cada atualização oferece sincronização individual ou a opção de ignorar o
commit. A escolha de ignorar é persistida no `globalState`, identificada pelo
workspace, configuração da fonte e commit, sem alterar `.dex/sync.json`.

Durante a composição, a extensão mantém a pasta `skills` no lugar e substitui
somente seus arquivos e subdiretórios. Uma cópia temporária do conteúdo anterior
permite restaurá-lo se a atualização falhar. Isso evita renomear a pasta
observada pelo editor, operação que pode falhar com `EPERM` no Kiro.

A extensão é ativada em `onStartupFinished` para registrar comandos, criar a
Tree View, observar as configurações e executar `dex.checkSkillsUpdates`. Em
verificação consulta as fontes habilitadas globais e de todas as pastas abertas,
sem sincronizá-las.

A configuração declarativa fica em `.dex/sync.json`. A ativação não cria o
arquivo nem mantém uma fonte implícita em memória. `dex.addSource` é o fluxo que
cria a primeira configuração e continua exigindo um workspace confiável para
escrita.

As ações inline da Tree View são declaradas em `view/item/context`. A remoção
atualiza primeiro `.dex/sync.json` e preserva o cache por padrão; a exclusão da
cópia local depende de uma segunda escolha explícita do usuário.

As ações globais são declaradas em `view/title`. `dex.addSource` começa por uma
lista de catálogos conhecidos, com Dex AI, GCT e GCT Staging no início e a fonte personalizada
no fim. Somente a opção personalizada solicita os campos por caixas de entrada;
a configuração completa é normalizada e validada antes da escrita. Depois da
inclusão, `SourceService.syncSource` executa automaticamente a primeira
sincronização; uma falha não desfaz o cadastro já persistido.

Somente comandos no grupo `navigation` aparecem diretamente no header. As
ações `dex.openSyncConfig` e `dex.checkSkillsUpdates` usam o grupo
`1_configuration` para permanecer no menu de três pontos.

`dex.syncSources` é a sincronização global usada no header da view.
`dex.syncSource` recebe o item como argumento, atualiza somente seu cache e
recompõe o destino com todas as fontes habilitadas.

`dex.answerSpecQuestionnaire` procura exclusivamente por
`.specs/dex/*/*.refinement-questionnaire.json` em todas as raízes abertas. O
parser exige `schemaVersion: 1`, campos obrigatórios, IDs únicos e status
coerente com as respostas. Cada resposta é gravada por substituição segura antes
de o painel confirmar o salvamento; questionários rejeitados nunca são
sobrescritos. O `QuickPick` seleciona o questionário e um webview agrupa as
perguntas por seção, envia alterações com debounce e recebe a confirmação de
cada gravação serializada pela extensão.

O canal de saída `Dex` registra as etapas de consulta, download, validação,
atualização do cache e composição. Erros do GitHub distinguem repositório,
referência, pasta ou arquivo ausente, limite de API e respostas inválidas; o
canal é exibido automaticamente quando uma sincronização falha.

## Localização

Textos do manifesto usam chaves no formato `%chave%`. Ao adicionar ou alterar
um comando, mantenha a mesma chave nos dois catálogos `package.nls.json` e
`package.nls.pt-br.json`.

## Verificação manual

1. Inicie o Extension Development Host com `F5`.
2. Abra um workspace de teste.
3. Adicione uma fonte pelo botão `+`, escolhendo o catálogo Dex ou uma fonte
   personalizada.
4. Execute `Dex: Sincronizar fontes de skills` pelo header da Tree View.
5. Confirme que `.agents/skills` no VS Code ou `.kiro/skills` no Kiro contém os
   arquivos sincronizados.
6. Para validar questionários, crie um JSON conforme o contrato em
   `.specs/dex/<feature>/`, execute **Dex: Responder questionário de
   especificação** e confirme o uso de sugestões, edição, autosave, retomada e
   atualização do status.

## Provedores Git

O contrato `SourceProvider` isola resolução de revisão e download. O `GitSourceProvider` é o padrão de todas as fontes, inclusive GitHub HTTPS. O provider REST público do GitHub exige `provider: github` explícito. A composição usa um manifesto local por workspace/editor com hashes de conteúdo e detecta colisões antes de escrever.

`artifactDestination` define destinos por tipo de artefato e editor. `managed-artifacts.ts` planeja mudanças e rollback antes de escrever; `mcp-composition.ts` valida fragmentos e normaliza os campos gerenciados por servidor, mantendo opções de autorização exclusivamente locais.


Fontes com `pluginPath` baixam o pacote de um único commit, validam o manifesto e
normalizam os componentes para o cache comum. A revisão instalada inclui o
caminho do plugin; componentes ausentes são opcionais. A composição continua
usando os adaptadores de destino e o manifesto de propriedade por hash.

### Limites da API GitHub

O provider GitHub público usa requisições anônimas, sem buscar ou registrar
tokens, e serializa chamadas REST na instância da extensão. Usa respostas
403/429, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After` e
indícios de limite secundário no corpo apenas para classificação; não exibe
o corpo HTTP. Mantém a pausa por host enquanto a instância estiver ativa,
reutiliza árvores de commits imutáveis e compartilha resoluções iguais durante
cada verificação de atualizações. O download raw tem concorrência limitada.
Para falhas com espera curta, aplica backoff e até duas retentativas dentro
de um orçamento de espera de 10 segundos por requisição; sem prazo utilizável,
aguarda pelo menos um minuto antes de aceitar uma nova tentativa.
O provider Git local é o padrão e não depende da API REST pública.

O catálogo pessoal importado usa a chave `dex.personalKnownSources` do estado
global da extensão, sem habilitar sincronização de configurações. O contrato
de importação tem allowlist estrita dos campos de fonte e metadados opcionais,
valida o manifesto completo e preserva os dados sem acessar repositórios.
