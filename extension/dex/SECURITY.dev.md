# Auditoria de dependências e análise estática

- Execute `npm run audit:security` na pasta `extension/dex/`. O gate verifica o
  lockfile inteiro, inclusive dependências de desenvolvimento; altas/críticas
  reprovam o CI, assim como consulta malsucedida ou relatório inconsistente.
  Moderadas são informadas e não são dispensas de severidade alta.
- O CodeQL analisa JavaScript/TypeScript nas mudanças da main e dos PRs, incluindo
  scripts de CI e excluindo testes unitários. O resultado é publicado em **Security >
  Code scanning**; o gate lê também o SARIF gerado e reprova alertas com CVSS de
  segurança igual ou superior a 7.0. Não é necessário usar um PAT de publicação.
- O job de publicação depende dos jobs de validação, auditoria e CodeQL. Não
  ignore falhas de análise. Solicite a um administrador os checks obrigatórios
  `Validar e empacotar extensão`, `Auditar dependências` e
  `Validar segurança do código (CodeQL)`. Confirme a disponibilidade da análise
  avançada CodeQL no repositório em Settings > Code security. Se estiver
  habilitada a configuração padrão conflitante, coordene sua troca antes de
  adotar o workflow. É recomendável exigir também o check de resultados da
  análise estática na proteção da main.

## Dependabot

Atualizações npm e GitHub Actions são avaliadas semanalmente, com patches e
minors agrupados. Majors são separados para revisão. PRs do Dependabot
executam os mesmos gates do restante dos PRs. Não há auto-merge.

Para um PR do Dependabot que altera o manifesto/lockfile da extensão,
atualize também a versão (por exemplo, `npm version patch --no-git-tag-version`
na extensão) e o changelog correspondente antes do merge. Isso também pode
ser feito em uma branch de revisão que incorpore os commits do bot, sem
aprovar/publicar automaticamente e mantendo o gate de aumento de versão.
Um PR que altera exclusivamente Actions ou arquivos fora da extensão não exige
incremento pela regra atual. As Actions estão fixadas em SHAs completos de
releases upstream; o Dependabot mantém essas referências atualizáveis.

## Triagem inicial (23/12/2026)

Auditoria do lockfile da main: **21** entradas vulneráveis reportadas pelo npm
(15 altas, 6 moderadas). Atualizações compatíveis do lockfile, sem
`npm audit fix --force`, corrigiram os primeiros avisos. A atualização
coordenada para `@vscode/vsce` 4.1.1 e `ovsx` 1.5.0 (ambos compatíveis com Node 24)
removeu a cadeia antiga de Cheerio/Domutils/Parse5 e manteve Parse5 8.1.1.

Após as atualizações e inclusão das dependências de CI, a auditoria real reportou
**0 críticas, 0 altas e 5 a 6 moderadas** nas últimas consultas (a sexta
foi a propagação do alerta de vsce para ovsx). As entradas incluem efeitos
transitivos de três avisos:

| Aviso | Dependência direta do aviso | Cadeia afetada |
| --- | --- | --- |
| [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) | glob 13.0.7 | test-exclude / c8 |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | minimatch 10.2.6 | vsce / ovsx / glob / test-exclude / c8 |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | minimatch 10.2.6 | vsce / ovsx / glob / test-exclude / c8 |

São ferramentas de desenvolvimento/empacotamento, não dependências de runtime da
extensão. Os avisos continuam visíveis na auditoria. As atualizações sugeridas
por `npm audit fix` exigem mudar as majors suportadas pelos consumidores ou
retroceder os próprios consumidores (o downgrade de vsce reintroduziria
Cheerio). Evitamos forçar versões transitivas incompatíveis e downgrade.
Revisar em 06/01/2027 ou antes se houver PR do Dependabot/novo aviso de segurança.
Não há exceção para vulnerabilidades altas ou críticas.

As fixtures de política podem ser verificadas sem rede com
`node --test scripts/check-security.test.mjs`. O audit real consulta o registro
npm, e o CodeQL real depende do runner e do serviço do GitHub.
