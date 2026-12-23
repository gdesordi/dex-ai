# Dex

Dex gerencia fontes públicas e privadas de skills, agentes, instruções e MCP em repositórios Git e compõe os
catálogos no workspace ou no perfil global pelo Visual Studio Code ou pelo Kiro.

## Como usar

1. Abra uma pasta ou workspace confiável.
2. No Explorer, localize a seção **Fontes de skills Dex**.
3. Use o botão `+`, escolha o destino **Workspace** ou **Global** e selecione
   o catálogo Dex ou uma fonte personalizada.
4. Use o botão de sincronização no cabeçalho para atualizar todas as fontes
   habilitadas.

A extensão identifica o editor automaticamente e grava a composição em:

- Visual Studio Code: `.agents/skills`;
- Kiro: `.kiro/skills`.

No destino global, as skills ficam em `~/.agents/skills` no VS Code e
`~/.kiro/skills` no Kiro. `~` representa a pasta pessoal no macOS, Linux ou
Windows. As fontes globais são independentes das fontes de cada workspace.

Os agentes baixados ficam em `.agents/agents` no Visual Studio Code ou em
`.kiro/agents` no Kiro. Cada repositório de agentes pode disponibilizar as duas
variações na pasta configurada: a extensão instala apenas arquivos `.md` no
Visual Studio Code e em outros editores, ou apenas arquivos `.json` no Kiro.
No destino global, os agentes ficam em `~/.copilot/agents` no VS Code e
`~/.kiro/agents` no Kiro.

É necessário ter acesso à internet durante a sincronização e a verificação de
atualizações. Instale o Git e disponibilize-o no PATH do editor: ele é o
provider padrão de todas as fontes, inclusive repositórios públicos do GitHub.
Quem precisar usar a API pública do GitHub pode optar por `"provider": "github"`.

## Permissões do Kiro

Na paleta de comandos, execute **Dex: Propagar permissões no Kiro** para copiar
`~/.kiro/settings/permissions.yaml` para cada subpasta de
`~/.kiro/workspace-roots`. Arquivos existentes são preservados. Em caso de
falha, consulte os detalhes no canal de saída **Dex**.

## Tempo do mês

No lado direito da barra de status, a Dex mostra um ícone de relógio e o
percentual de dias úteis já transcorridos no mês atual. O cálculo considera
segunda a sexta-feira, inclui o dia útil atual e não desconta feriados. Passe o
mouse sobre o indicador para ver a quantidade de dias úteis transcorridos e o
total do mês. O valor é atualizado na virada de cada dia local.

## Configuração por workspace

As fontes ficam declaradas em `.dex/sync.json` na raiz selecionada. Abrir uma
pasta sem esse arquivo não cria configuração, adiciona fontes ou sincroniza
skills automaticamente. Durante a ativação, a extensão consulta apenas o
catálogo público de fontes conhecidas para manter o seletor atualizado; essa
consulta não altera o workspace. O arquivo é criado somente quando uma fonte é
adicionada pela extensão.
As fontes globais usam uma configuração separada no armazenamento da extensão.

Exemplo de configuração:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "dex-ai",
      "repository": "https://github.com/gdesordi/dex-ai",
      "ref": "main",
      "path": "skills",
      "agentsPath": "agents",
      "enabled": true
    }
  ]
}
```

Cada fonte define um identificador único, a URL HTTPS ou SSH do repositório Git, uma branch,
tag ou commit, o caminho do catálogo de skills no repositório e se participa
das sincronizações. `agentsPath` é opcional e define o caminho dos agentes no
mesmo repositório. Em workspaces com várias raízes, os comandos globais
solicitam qual pasta deve ser usada.

## Sincronização

O botão de sincronização no cabeçalho baixa todas as fontes habilitadas, valida
seus catálogos de skills, atualiza a cópia local isolada de cada fonte e recompõe
os destinos do workspace. Quando `agentsPath` estiver configurado, os agentes
também são baixados e atualizados. Skills ou agentes de mesmo nome em fontes
diferentes são rejeitados.

O botão de sincronização de uma fonte atualiza somente a fonte selecionada. O
destino é recomposto com sua nova cópia e com as cópias locais das demais fontes
habilitadas.

Ao adicionar uma fonte conhecida ou personalizada, a extensão inicia
automaticamente sua primeira sincronização. Se ela falhar ou for cancelada, a
configuração é preservada para uma nova tentativa manual.

Durante a composição, as pastas de skills e agentes permanecem no lugar e
somente seu conteúdo é substituído. A extensão mantém uma cópia temporária do
conteúdo anterior para restauração em caso de falha. Itens locais de nomes diferentes são preservados. A Dex registra a origem e o hash dos itens instalados; colisões com artefatos locais ou alterações em itens gerenciados bloqueiam a composição. Mova ou faça backup do item em conflito antes de tentar novamente.

Se o download de uma fonte falhar durante a sincronização global, a extensão
registra a falha e usa sua última cópia local válida, quando disponível, para
compor o destino. Os detalhes ficam no canal de saída **Dex**.

A verificação de atualizações ocorre na inicialização da extensão e também pode
ser executada manualmente. Ela verifica as fontes globais e as de todas as pastas
abertas. Para cada repositório configurado, ela
resolve a referência remota e compara seu commit com o commit armazenado na
última sincronização, sem depender de um manifesto de versão e sem baixar o
catálogo. Mudanças de repositório, referência ou caminho também indicam que a
fonte precisa ser sincronizada.

Para cada atualização disponível, a notificação oferece **Atualizar**, que
sincroniza a fonte, e **Ignorar essa versão**. A versão ignorada fica registrada
no armazenamento da extensão para aquela fonte e workspace; um novo commit
volta a gerar uma notificação. Ignorar não sincroniza nem altera o catálogo.

Ao alterar uma fonte de `enabled: true` para `enabled: false`, a extensão remove
imediatamente do workspace as skills e os agentes fornecidos por ela e informa
quantos itens foram removidos. A cópia local isolada da fonte é preservada.

O estado também pode ser alternado pelo botão exibido em cada fonte na Tree
View. Ao reativar uma fonte, a extensão a sincroniza imediatamente para
restaurar suas skills e agentes no destino. Se a sincronização falhar ou for cancelada, a
fonte permanece ativa para permitir uma nova tentativa manual.

## Tree View

A seção **Fontes de skills Dex** lista as fontes globais e as de cada raiz do workspace.

- O botão `+` lista primeiro os catálogos conhecidos — Dex AI, GCT, GCT Staging, TOTVS
  EngPro ADVPL/TLPP e TOTVS EngPro Superpowers — e mantém **Fonte de skills
  personalizada** como última opção. A lista é atualizada pelo catálogo público
  do Dex durante a ativação; se ele estiver indisponível ou inválido, a extensão
  usa a lista distribuída na instalação.
- O botão de sincronização do cabeçalho atualiza todas as fontes habilitadas.
- O ícone verde de OK indica que a fonte foi sincronizada e aplicada ao destino.
  Uma fonte habilitada, mas ainda não sincronizada, tem ícone neutro. Durante
  a sincronização, aparece o ícone de progresso; falhas e conflitos aparecem
  em vermelho, ou em amarelo quando ainda há uma revisão anterior instalada.
  Avisos de importação e sincronizações canceladas/interrompidas também são
  destacados em amarelo. A descrição informa o estado e a saída Dex contém
  detalhes. O último resultado é preservado localmente por fonte e workspace.
  Fontes inativas ficam em cinza. Os botões de cada fonte permitem ativá-la ou
  desativá-la, sincronizá-la quando ativa, abrir seu repositório ou removê-la.
- O menu de três pontos permite abrir `.dex/sync.json` e verificar atualizações.

Clicar em uma fonte apenas a seleciona; o repositório é aberto pelo botão
correspondente. Ao remover uma fonte, é possível preservar ou apagar sua cópia
local isolada.

## Comandos

- `Dex: Sincronizar fontes de skills`: sincroniza todas as fontes habilitadas e
  recompõe o destino.
- `Dex: Sincronizar fonte de skills`: sincroniza a fonte selecionada e recompõe
  o destino com todas as fontes habilitadas.
- `Dex: Ativar fonte de skills` e `Dex: Desativar fonte de skills`: alternam a
  participação da fonte nas sincronizações diretamente pela Tree View.
- `Dex: Verificar atualizações das fontes`: compara os commits locais com as
  referências remotas configuradas.
- `Dex: Adicionar fonte de skills`: permite escolher um catálogo conhecido ou
  cadastrar uma fonte personalizada, inclusive um caminho opcional de agentes,
  em `.dex/sync.json`.
- `Dex: Abrir configuração de fontes`: abre `.dex/sync.json` para edição.
- `Dex: Abrir repositório da fonte`: abre no navegador a origem selecionada.
- `Dex: Remover fonte de skills`: remove a fonte da configuração e oferece a
  opção de apagar sua cópia local.
- `Dex: Responder questionário de especificação`: localiza questionários JSON
  mantidos pela `dex-spec-manage` em `.specs/dex/` e abre um painel para aceitar
  sugestões ou editar todas as respostas com salvamento automático.

## Questionários de especificação

A skill `dex-spec-manage` mantém cada questionário exclusivamente no arquivo
`<feature>.refinement-questionnaire.json`. Ao executar o comando de resposta, a
extensão procura esses arquivos em todas as pastas do workspace, apresenta os
pendentes primeiro e também permite revisar questionários já respondidos.

O painel agrupa as perguntas por seção, mostra o progresso e informa quando as
alterações foram salvas. O estado pode ser **Pendente**, **Respondido
parcialmente** ou **Respondido**. Fechar o painel preserva as respostas já
salvas. Arquivos inválidos ou com versão de schema incompatível não são
alterados; os detalhes ficam no canal de saída **Dex**.

Depois de responder, solicite à `dex-spec-manage` que sincronize ou consolide a
spec usando as respostas diretamente do JSON.

Os comandos acompanham o idioma do editor em inglês ou português do Brasil.
Nenhuma fonte é consultada ou sincronizada automaticamente durante a ativação.


## Fontes privadas (Azure Repos e outros servidores Git)

Instale o Git e configure previamente o acesso pelo Git Credential Manager
ou SSH, conforme a política da organização. A Dex usa o Git local, sem solicitar
ou armazenar tokens e sem abrir prompts interativos. Confirme o acesso com
`git ls-remote <URL>` antes de sincronizar. Use URLs HTTPS sem credenciais ou
URLs SSH completas (`ssh://git@host/caminho`); não use URLs com PAT.
Sem o campo `provider` (ou com `"provider": "git"`), todas as fontes usam
Git local, inclusive GitHub via HTTPS. As fontes existentes sem o campo
passam a usar Git local após a atualização, sem alterar o JSON.
Para manter o acesso pela API pública a um repositório HTTPS em github.com,
configure explicitamente `"provider": "github"` ou selecione essa opção no cadastro.
A API pública não usa autenticação; o limite é compartilhado com outras
requisições anônimas do mesmo endereço IP. Ao atingir o limite, o Dex respeita
`Retry-After` e o horário de reset, com até duas retentativas para pausas curtas.
Se a espera superar o orçamento de 10 segundos, informa quando tentar novamente.
A fonte continua cadastrada: use **Sincronizar fonte** no Explorer após o
horário informado (UTC). Se o limite persistir, remova `provider` ou configure `"provider": "git"`
na fonte existente para voltar ao Git local, inclusive em repositórios públicos,
sem precisar incluir tokens na configuração.


Exemplo de `.dex/sync.json` versionado no projeto:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "team",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "path": "team/skills"
    },
    {
      "id": "tlpp",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "path": "stacks/tlpp/skills"
    }
  ]
}
```

Adicione as fontes de Angular e .NET conforme necessário, usando
`stacks/angular/skills` e `stacks/dotnet/skills`. O Git baixa a revisão
em um repositório temporário sem checkout e remove esse repositório ao final.
A configuração privada não precisa ser publicada no catálogo público Dex.

## Instruções e MCP no Kiro

Uma fonte pode declarar `instructionsPath` (pasta com arquivos Markdown na
raiz) e `mcpPath` (pasta com arquivos JSON na raiz). O campo `path` continua
sendo o catálogo de skills; use `null` quando a fonte não distribuir skills.
Por exemplo:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "team",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "path": "team/skills",
      "instructionsPath": "team/instructions",
      "mcpPath": "team/mcp"
    },
    {
      "id": "angular",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "path": null,
      "instructionsPath": "stacks/angular/instructions"
    }
  ]
}
```

No Kiro, instruções são copiadas para `.kiro/steering/` e servidores MCP
são mesclados por nome em `.kiro/settings/mcp.json` (ou no equivalente global).
Os arquivos de instruções podem usar o frontmatter de steering do Kiro. Um
fragmento MCP, por exemplo `team/mcp/docs.json`, contém:

```json
{
  "mcpServers": {
    "docs": { "url": "https://example.org/mcp" }
  }
}
```

Servidores novos são instalados desativados, sem aprovação automática de
ferramentas; revise e habilite no Kiro. A Dex preserva `disabled` e
`autoApprove` definidos localmente para servidores gerenciados. Não armazene
segredos no catálogo; use referências a variáveis de ambiente conforme o Kiro.
Colisões de nomes e mudanças locais nos demais campos bloqueiam a composição.
Outros servidores e campos de configuração locais são preservados.
A remoção/desativação exclui somente itens gerenciados e não alterados.
No VS Code, instruções e MCP ainda não são instalados; skills e agentes
continuam utilizando os destinos anteriores.

## Agent Plugins no AI Toolkit

A alternativa aos caminhos manuais é importar um pacote conforme o formato
[Agent Plugins](https://agent-plugins.org/), com `plugin.json` na raiz de
cada pacote (versões do esquema 1.0.0 e 1.1.0).

**Obrigatório:** cada `plugin.json` deve declarar `$schema` e `name`.
O Dex aceita exatamente estes valores para `$schema`:

- `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`
- `https://agent-plugins.org/schemas/1.1.0/plugin.schema.json`

O campo opcional `version` é a versão do **seu plugin**, não a versão do
schema. Um manifesto com apenas `name`, `version` e `description` não é
suficiente: sem `$schema`, o Dex rejeita a sincronização. Corrija o arquivo
no repositório de origem e sincronize a fonte novamente, sem recadastrá-la.

Por exemplo:

```text
ai-toolkit/
├── team/
│   ├── plugin.json
│   ├── skills/
│   │   └── code-review/
│   │       └── SKILL.md
│   ├── instructions/
│   │   └── team.md
│   ├── dev.kiro/
│   │   └── steering/
│   │       └── workflow.md
│   └── mcp.json
└── stacks/
    ├── dotnet/
    │   └── plugin.json
    ├── tlpp/
    │   └── plugin.json
    └── angular/
        └── plugin.json
```

Exemplo de `team/plugin.json`:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json",
  "name": "team",
  "version": "1.0.0",
  "description": "Práticas de engenharia da equipe"
}
```

Em `.dex/sync.json`, selecione somente os pacotes pertinentes ao projeto.
Um projeto TL++ pode usar:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "team",
      "provider": "git",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "pluginPath": "team"
    },
    {
      "id": "tlpp",
      "provider": "git",
      "repository": "https://dev.azure.com/org/project/_git/ai-toolkit",
      "ref": "v1.0.0",
      "pluginPath": "stacks/tlpp"
    }
  ]
}
```

Use `pluginPath: "."` para um pacote na raiz do repositório. No comando
Adicionar fonte, selecione **Agent Plugin**. Não combine `pluginPath` com
`path` (exceto `null`), `agentsPath`, `instructionsPath` ou `mcpPath`
na mesma fonte. Fontes antigas continuam funcionando.

| Componente do pacote | Distribuição pelo Dex |
| --- | --- |
| `skills/<nome>/SKILL.md` e recursos | Skills no destino do editor |
| `instructions/*.md` | Convenção Dex, não parte do padrão; steering do Kiro |
| `dev.kiro/steering/*.md` | Steering específico do Kiro |
| `mcp.json` | Servidores MCP no Kiro |
| `hooks.json`, runtime do plugin, agentes e outras extensões | Não importados |

Exemplo de `mcp.json` do pacote (mesma versão de esquema do manifesto):

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json",
  "mcpServers": {
    "docs": {
      "type": "streamable-http",
      "url": "https://example.org/mcp"
    }
  }
}
```

O Dex importa a configuração MCP sem executar comandos: stdio com executável
disponível no PATH e argumentos/ambiente independentes do diretório do pacote;
HTTP e SSE são convertidos para a configuração por URL do Kiro, que seleciona
o transporte. Não há garantia de reprodução do transporte inicial do padrão.
O Dex não oferece um runtime de plugins: caminhos de executáveis do pacote,
`cwd`, variáveis `PLUGIN_ROOT` / `PLUGIN_DATA`, hooks, extensões de servidores
e instruções dinâmicas de Powers não são suportados. Não são importadas
aprovações de ferramentas. Servidores novos ficam desativados e as escolhas
locais de servidores já gerenciados são preservadas, conforme acima.

O manifesto inválido impede a atualização do pacote. Skills ou servidores
inválidos/não suportados são individuais e ignorados com aviso no canal Dex;
um MCP inválido é ignorado como componente. A composição reflete os componentes
importáveis da revisão atual, inclusive remoções de itens gerenciados (sujeitas
à proteção por hash). Colisões de nomes de artefatos não são sobrescritas.
O suporte é de importação do formato, não de execução nativa ou de conformidade
integral com o padrão Agent Plugins.

### Catálogo pessoal de fontes

Execute **Dex: Importar catálogo pessoal de fontes** na paleta de comandos ou
no menu da árvore de fontes. Selecione um JSON local, versão 1, por exemplo:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "team-toolkit",
      "label": "Toolkit da equipe",
      "description": "Catálogo interno de exemplo",
      "repository": "https://git.example.invalid/team/toolkit",
      "ref": "main",
      "pluginPath": "team"
    }
  ]
}
```

Usa o formato de `.dex/sync.json`, com `label` e `description` opcionais.
Não inclua credenciais: utilize o Git local e sua configuração de autenticação.
A importação valida o manifesto inteiro, mostra um resumo e pede confirmação;
não baixa, instala nem ativa artefatos. As entradas ficam no estado global
local da extensão, independente do catálogo oficial. Reimportar atualiza
entradas pelo mesmo ID, preserva as não incluídas e rejeita colisões ambíguas.
Se uma atualização oficial passar a compartilhar uma identidade, ambas aparecem
identificadas; não se sobrescrevem. Para instalar, escolha a entrada prefixada
com **Pessoal** no comando Adicionar fonte e selecione workspace ou escopo global.
Remover uma fonte instalada não remove sua entrada no catálogo pessoal.
