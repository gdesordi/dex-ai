# Desenvolvimento do Dex AI

Este documento reúne informações para desenvolver e manter o repositório. A
documentação prática para usuários está no [README.md](README.md).

## Estrutura do projeto

```text
.
├── extension/dex/       Extensão Dex para Visual Studio Code e Kiro
├── skills/              Catálogo distribuído pela extensão
├── CHANGELOG.md         Histórico de mudanças de todo o projeto
├── .specs/dex/          Specs gerenciadas exclusivamente pelas skills Dex
├── specs/               Especificações gerenciadas por outros fluxos
└── .vscode/             Configuração de build e debug da extensão
```

Detalhes da arquitetura e do fluxo de depuração da extensão estão em
[extension/dex/README.dev.md](extension/dex/README.dev.md).

## Configuração de fontes

Cada workspace pode declarar o estado desejado em `.dex/sync.json`. O arquivo
não é criado durante a ativação; surge somente após uma ação explícita de
cadastro:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "dex-ai",
      "repository": "https://github.com/gdesordi/dex-ai",
      "ref": "main",
      "path": "skills",
      "enabled": true
    }
  ]
}
```

O contrato exige:

- `id` único em kebab-case;
- repositório Git por HTTPS ou SSH; Git local por padrão;
- `ref` indicando branch, tag ou commit;
- `path` POSIX relativo à raiz do repositório;
- `enabled` para participação na sincronização global.

A extensão valida a configuração e os `SKILL.md`, resolve referências para
commits, armazena fontes separadamente e rejeita caminhos inseguros ou colisões
entre nomes de skills. Cada raiz de workspace possui configuração e
armazenamento independentes.

O destino é selecionado por `vscode.env.appName` e `vscode.env.uriScheme`:

- VS Code usa `.agents/skills`;
- Kiro usa `.kiro/skills`.

## Catálogo de skills

Cada skill fica em `skills/<nome>/SKILL.md`. O frontmatter deve conter `name` e
`description`, e `name` deve corresponder ao diretório.

O catálogo atual inclui:

- `node-version-bump`: atualiza versões SemVer em projetos Node.js;
- `dex-spec-manage`: cria, refina e mantém especificações funcionais do Dex;
- `dex-spec-plan`: cria planos a partir das especificações do Dex e, quando
  solicitada, executa o escopo e atualiza o checklist de tarefas validadas.

## Revisões e versionamento

O catálogo e a extensão usam identificadores independentes:

- o catálogo sincronizado é identificado pelo commit Git resolvido para a
  referência configurada;
- `extension/dex/package.json` contém a versão da extensão.

As mudanças relevantes de todo o projeto são registradas no
[CHANGELOG.md](CHANGELOG.md). O histórico específico de versões da extensão
também permanece em
[extension/dex/CHANGELOG.md](extension/dex/CHANGELOG.md).

Não crie commit, tag, release ou publicação sem solicitação explícita.

## Validação da extensão

Use Node.js 24, conforme o `.nvmrc` na raiz do repositório. O workflow da
extensão usa a mesma versão para validar, empacotar e publicar.

Execute em `extension/dex/`:

```sh
npm ci
npm run compile
npm run check
```

O `check` inclui compilação/validação de tipos, testes com cobertura integral,
validação offline da árvore real de skills e fontes e consistência do manifesto,
traduções, comandos, lockfile e changelog. O gate de versão roda no CI com as
revisões Git de base e destino; suas regras também têm testes locais.
A cobertura exige no mínimo 80% de statements, linhas, branches e funções.
O c8 usa V8 e source maps; statements e linhas podem coincidir. Inclui
módulos de produção não importados (zero cobertura), excluindo somente testes
e `source-provider.ts`, que contém exclusivamente tipos/interfaces.
O HTML e LCOV ficam em `extension/dex/coverage/` e são disponibilizados
como artefato do CI. Testes usam arquivos temporários, Git/HTTP simulados ou
repositório Git de fixture, sem credenciais, sem executar MCP e sem dependência
da disponibilidade de catálogos externos.

A auditoria real de dependências consulta o npm Registry e roda em um job
separado (`npm run audit:security`). Para a política e a triagem de avisos
existentes, consulte [SECURITY.dev.md](extension/dex/SECURITY.dev.md).
O CodeQL roda no GitHub Actions. Os três jobs (validação, auditoria e CodeQL)
precisam passar para publicar.

Para gerar um VSIX local sem publicar:

```sh
npm run package
```

As convenções para agentes e manutenção automatizada estão em
[AGENTS.md](AGENTS.md).

## Publicação da extensão pelo GitHub Actions

O workflow [Validação e publicação da extensão Dex](.github/workflows/extension-release.yml)
executa os checks e gera o VSIX em PRs para a `main`, sem acessar credenciais das lojas. Após a integração, o evento
`push` na `main` do repositório original repete esses checks. Se a versão
estável `X.Y.Z` de `extension/dex/package.json` aumentar, o workflow publica o
mesmo VSIX no Visual Studio Marketplace e no Open VSX. Uma mudança sem aumento
de versão não publica nada. O catálogo de skills continua independente.

Configuração administrativa recomendada (verifique os checks executados antes de marcar como obrigatórios; o YAML sozinho não ativa a proteção). Na inspeção de 23/12/2026, a main estava sem proteção ou ruleset habilitado; a consulta administrativa detalhada retornou 403. A configuração da proteção permanece pendente:

1. Proteja a `main`: exija PR, aprovação e os checks **Validar e empacotar extensão**, **Auditar dependências** e
   **Validar segurança do código (CodeQL)** em todos os PRs; não permita push direto ou forçado. A publicação depende
   de um push à `main`, e a proteção é o que garante que ele resulte de um PR.
2. No GitHub, crie o environment `extension-publish`, permita apenas a branch
   `main` e configure os secrets `VSCE_PAT` (publisher `sordi` no Marketplace)
   e `OVSX_PAT` (namespace `sordi` no Open VSX). Use credenciais exclusivas de
   publicação e adicione aprovação no ambiente se a equipe quiser um gate manual.
3. No PR de release, atualize a versão da extensão e seu lockfile (por exemplo
   com `npm version patch --no-git-tag-version` em `extension/dex/`) e registre
   a versão nos changelogs da extensão e do projeto. O mesmo vale para PRs
   agrupados do Dependabot que alteram arquivos da extensão: revise as mudanças
   e atualize versão/changelog na branch do PR antes de mesclar. Não há auto-merge
   irrestrito nem publicação em PRs. Incremente para uma versão ainda não publicada nas
   duas lojas.

Se só uma loja concluir, corrija o erro e reexecute o workflow da mesma revisão.
Cada CLI ignora a versão se ela já existir naquela loja; isso não substitui a
verificação de que ambas mostram a versão desejada. Use a publicação local
apenas como contingência, evitando concorrer com o workflow da mesma versão.
