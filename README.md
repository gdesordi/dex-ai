# Dex AI

Dex AI é uma extensão compatível com Visual Studio Code e Kiro que sincroniza
skills e outros artefatos de múltiplos repositórios Git públicos ou privados para o workspace ou a pasta
global do usuário.

## Como usar

Abra a Paleta de Comandos e execute `Dex: Configurar skills`. A extensão baixa
as fontes habilitadas e instala as skills no diretório correto:

- Visual Studio Code: `.agents/skills`;
- Kiro: `.kiro/skills`.

O arquivo `.dex/sync.json` só é criado quando você adiciona uma fonte pelo botão
`+`. Por padrão, todas as fontes usam o Git local instalado e disponível no PATH do editor.
A API pública do GitHub é uma opção explícita (`"provider": "github"`).

## Gerenciar fontes

A view **Fontes de skills Dex**, no Explorer, permite:

- escolher o catálogo Dex ou uma fonte personalizada pelo botão `+`;
- sincronizar todas as fontes pelo botão do header;
- sincronizar somente uma fonte pelo botão inline do item;
- abrir o repositório de uma fonte no navegador;
- remover uma fonte;
- abrir `.dex/sync.json` pelo menu de três pontos.

Durante a ativação, a extensão consulta o catálogo público de fontes conhecidas
para manter o seletor atualizado sem exigir uma nova publicação. Se a consulta
falhar ou o catálogo for inválido, a lista distribuída pela extensão é usada.
Essa consulta não altera fontes já declaradas no workspace.
Na inicialização, a extensão também verifica atualizações nas fontes globais e
nas fontes de todas as pastas abertas.
Para cada atualização encontrada, é possível sincronizar a fonte ou ignorar o
commit informado até que uma nova versão esteja disponível.

Uma fonte possui um identificador, a URL HTTPS ou SSH do repositório Git, uma branch, tag ou
commit e o caminho da pasta de skills no repositório. O cadastro guiado solicita
essas informações e atualiza a Tree View automaticamente.

Em workspaces com várias raízes, cada pasta mantém fontes e sincronização
independentes. A extensão também detecta conflitos quando duas fontes fornecem
uma skill com o mesmo nome.

O Dex também importa pacotes [Agent Plugins](https://agent-plugins.org/) em fontes Git privadas
via `pluginPath`, incluindo catálogos por equipe e stack. Cada `plugin.json`
deve declarar `$schema` e `name`. Consulte os
[exemplos e limites da importação](extension/dex/README.md#agent-plugins-no-ai-toolkit).

Para a lista completa de comandos e opções, consulte o
[README da extensão](extension/dex/README.md).

Para desenvolver a extensão, use Node.js 24, conforme o `.nvmrc` na raiz.
Para contribuir com o projeto, consulte o
[guia de desenvolvimento](README.dev.md).

Pull requests para `main` que alteram a extensão devem definir em
`extension/dex/package.json` uma versão estável maior que a da main. Alterações
exclusivas de catálogo, documentação fora da extensão ou `default-sources.json`
não exigem nova versão. Todos os PRs executam os gates de qualidade e segurança.

O histórico de mudanças do projeto está em [CHANGELOG.md](CHANGELOG.md).

## Refinar e executar especificações Dex

A skill [dex-spec-manage](skills/dex-spec-manage/SKILL.md) mantém as perguntas
e respostas do refinamento no JSON. A skill
[dex-spec-plan](skills/dex-spec-plan/SKILL.md) cria o plano em fases e, quando
solicitada a execução, marca no plano as tarefas que foram concluídas e
validadas. Bloqueios ficam anotados sem interromper tarefas independentes.

## Padronizar projetos Node.js

A skill [node-project-standards](skills/node-project-standards/SKILL.md)
inicializa ou adequa aplicações, CLIs, bibliotecas e monorepos Node.js com
documentação, scripts, TypeScript, testes, cobertura e gates de CI e publicação.
Preserva as ferramentas existentes e define cobertura inicial mínima de 80%
por métrica quando não há política anterior. A configuração não executa
publicações, releases ou criação de tags.

## Publicar aplicações no GHCR

A skill [node-app-ghcr](skills/node-app-ghcr/SKILL.md) configura, em projetos
com `package.json`, incluindo APIs e front-ends Angular e React, um workflow para construir e publicar a imagem Docker da aplicação
no GHCR ao enviar uma tag como `v1.0.0`. O workflow exige que a tag corresponda
exatamente à versão do manifesto. A skill também adiciona `npm run publish`
para criar e enviar essa tag, sem executar a publicação durante a configuração.

A imagem é publicada para `linux/amd64` e `linux/arm64`, com QEMU ou uma
alternativa verificada para o build das duas arquiteturas. Versões estáveis
também são promovidas para `latest`, reutilizando o digest da imagem versionada.
Essa promoção é serializada e compara versões SemVer para impedir que uma
versão antiga substitua uma mais nova; pré-releases não alteram `latest`.
Se a promoção falhar, a imagem versionada pode permanecer publicada sem a
atualização de `latest`.

Se optar pela API pública do GitHub e atingir o limite, aguarde o horário informado e sincronize a fonte existente, ou volte ao Git local removendo o campo `provider`. Veja o [guia da extensão](extension/dex/README.md).

Fontes privadas também podem ser distribuídas em um manifesto JSON local;
veja o [catálogo pessoal de fontes](extension/dex/README.md#catálogo-pessoal-de-fontes).
