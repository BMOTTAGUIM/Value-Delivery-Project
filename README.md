# Value Delivery Hub

Plataforma proposta para substituir o Ketra no fluxo de Value Delivery de Supply Chain. O Hub vai acompanhar a iniciativa desde o cadastro e o vínculo com o SPEND até o fechamento mensal, o arquivo de carga e a confirmação no Zycus. O SAP é o sistema oficial de compras. O Zycus é o sistema corporativo de reporte e aprovação.

## Escopo do redesenho

1. **Cadastro permanente.** A tela inicial lista todas as iniciativas cadastradas, inclusive sem cálculo no mês, sem código Zycus, encerradas ou canceladas. Cada iniciativa tem um identificador interno estável, versões e histórico de uploads.
2. **Uma planilha comercial.** O comprador entrega um único Excel para iniciativas e negociações. A proposta inicial é usar duas abas relacionadas por uma referência explícita, para que os itens da negociação possam ser registrados sem repetir os dados da iniciativa.
3. **SPEND fornecido pelo BI de Supply Chain.** O BI fornece a extração e seus metadados. O Hub guarda a versão utilizada, valida os registros e documenta o vínculo com contrato, pedido e item conforme o método.
4. **Fechamento mensal auditável.** O Hub registra o cálculo por competência, distingue realizado de projeção e gera o **Benefits Reporting** pronto para uso no padrão do fechamento de outubro, com valores mensais, acumulado anual e totais em BRL e USD. A memória de cálculo mostra as referências, a regra aplicada e o SPEND utilizado.
5. **Acompanhamento até o Zycus.** A partir do resultado validado, o Hub prepara o Bulk Upload da operação autorizada e acompanha a linha enviada, a aceitação ou rejeição, o estágio, a aprovação e a conciliação do valor.

O [fluxograma e a arquitetura candidata](docs/architecture.md) detalham como esses passos se conectam. O inventário com evidências do Ketra é mantido na área de trabalho de análise.

## Contexto de Value Delivery

**Value Delivery** é o processo de identificar, contratar, implementar, medir e validar benefícios gerados por Supply Chain para o negócio. Os benefícios podem ser financeiros, operacionais, técnicos, estratégicos, sustentáveis ou relacionados à mitigação de riscos.

Uma iniciativa só deve ser apresentada como **valor entregue** quando estiver implementada, mensurada, possuir evidências e tiver sido validada pelas funções responsáveis. O valor contratado ou o Saving estimado não representam, sozinhos, valor entregue.

### Ciclo de Value Delivery

O processo completo deve acompanhar as seguintes etapas:

1. **Identificação da oportunidade:** Supply Chain identifica uma oportunidade de redução de custo, melhoria operacional, ganho técnico, benefício estratégico, sustentabilidade ou mitigação de risco.
2. **Estruturação do baseline:** a referência anterior ou de mercado é documentada, incluindo escopo, volume, premissas, composição de custos, moeda, período e fonte.
3. **Sourcing e negociação:** são registradas as propostas, alternativas, condições comerciais e decisões que levaram ao resultado negociado.
4. **Contratação:** o benefício contratado é associado ao fornecedor, contrato, fechamento da negociação e pedido de compra quando aplicável.
5. **Implementação:** a solução, condição comercial, plano de trabalho ou alteração contratual passa a ser executada.
6. **Medição:** o resultado real é acompanhado por indicadores financeiros, operacionais, técnicos, de qualidade, segurança ou desempenho.
7. **Validação:** as funções responsáveis verificam evidências, cálculo, execução, reflexo financeiro e ausência de dupla contagem.
8. **Reporte:** o resultado validado é consolidado por comprador, área e período e preparado para o relatório ou carga no Zycus.

### Status sugeridos

Os status devem separar o que foi negociado do que foi efetivamente entregue:

- **Oportunidade identificada:** existe uma hipótese de benefício, ainda sem contratação.
- **Em sourcing ou negociação:** as alternativas comerciais estão sendo avaliadas.
- **Contratado:** a condição negociada foi formalizada, mas ainda não comprova entrega.
- **Implementado:** a nova condição ou solução está em execução.
- **Mensurado:** existem dados de resultado e evidências de desempenho.
- **Em validação:** as áreas responsáveis estão revisando cálculo, evidências e reflexo financeiro.
- **Validado / Valor entregue:** está implementado, mensurado, documentado e aprovado conforme os critérios internos.
- **Rejeitado ou suspenso:** há inconsistência, falta de evidência, alteração de escopo, perda do benefício ou outra pendência impeditiva.

O roteiro de aprovação deve registrar responsáveis, datas e justificativas. A publicação como realizado depende das evidências, da metodologia e da elegibilidade para o período e a fase de reporte. O progresso operacional, a validação financeira e o andamento no Zycus têm estados próprios.

### Saving versus Value Delivery

Saving é o resultado financeiro ou comercial identificado na negociação. Value Delivery é mais amplo: confirma se o benefício gerado por Supply Chain chegou ao negócio, foi implementado e continua existindo na operação.

Por isso, a redução do preço contratado não é suficiente. O acompanhamento deve considerar implementação, qualidade, produtividade, disponibilidade, cumprimento de SLA, segurança, aditivos, mudanças de escopo, custo total e eventual erosão do benefício durante a vigência.

#### Exemplo: contratação de manutenção

No cenário anterior, um serviço de manutenção custava R$ 12 milhões por ano, tinha disponibilidade de 88%, SLA de atendimento de 12 horas e alto número de paradas corretivas. Na nova contratação, o custo passou para R$ 11,5 milhões, a disponibilidade contratada subiu para 93%, o SLA passou para 6 horas e foi criado um plano preventivo estruturado.

O Saving inicialmente identificado é de R$ 500 mil. O Value Delivery precisa verificar também:

- se o plano preventivo foi implementado;
- se a disponibilidade efetivamente alcançou o resultado esperado;
- se as paradas corretivas foram reduzidas;
- se o SLA de 6 horas está sendo cumprido;
- se houve aditivos que consumiram a economia;
- se a qualidade e a segurança foram preservadas;
- qual é o custo total após a implementação.

Se a disponibilidade não melhorar ou se os aditivos consumirem a economia, o valor efetivamente entregue será diferente do valor originalmente contratado.

### Categorias e métodos de Saving

| Categoria | Benefício medido |
| --- | --- |
| **EBITDA** | Redução de custo, gestão de demanda ou aumento de receita com impacto no resultado operacional. |
| **Cash** | Melhoria de capital de giro, como prazo de pagamento e estoque, ou benefício de caixa relacionado a CAPEX. |
| **Value Protection** | Aumento de custo evitado ou margem protegida diante de uma pressão comprovada. |

A categoria descreve o efeito para o negócio. O método identifica a base de comparação, a fórmula e os dados necessários para medir esse efeito.

| Método ou referência | Comparação | Evidência a registrar |
| --- | --- | --- |
| Baseline | Referência aprovada versus condição negociada ou observada, em escopo e unidade comparáveis | Origem do baseline, componentes, moeda, período, quantidade elegível quando aplicável e valor utilizado. |
| MPAT | Proposta inicial registrada no template versus proposta final comparável | Valores, escopo, quantidades, condições e data de referência da negociação. |
| Orçamento | Orçamento de referência aprovado versus valor contratado ou realizado conforme o estágio | Linha de orçamento, vigência, evidência e tratamento financeiro da diferença. |
| Reajuste | Percentual de referência versus percentual negociado, sobre a parcela elegível | Índice, data-base, vigência, percentuais e composição dos custos. |
| Prazo de pagamento | Prazo original versus prazo negociado, segundo o método de capital de giro aprovado | Prazo, valor elegível, vigência e premissas financeiras aplicáveis. |

Uma iniciativa pode ter mais de uma contribuição de saving. Cada contribuição preserva seu método, versão da regra, evidências e valor mensal. A consolidação verifica sobreposições de SPEND e segue as regras de reconhecimento validadas com Finanças.

### Baseline e composição de custos

O **baseline** é a referência aprovada para estimar o custo ou resultado sem a intervenção. Conforme a metodologia, pode vir de histórico de SPEND, tarifas contratadas, orçamento aprovado ou referência comparável de mercado.

Exemplo: em um pedido de compra em que 60% do preço corresponde à mão de obra e 40% corresponde ao insumo, uma alteração no preço de mercado do insumo deve ser aplicada somente sobre os 40% relacionados ao insumo. Não é adequado aplicar essa variação proporcionalmente sobre o preço total, pois a mão de obra não sofreu a mesma alteração.

Essa composição evita reajustes indevidos e torna o cálculo do Saving reproduzível, transparente e aderente ao valor econômico real.

O baseline não é apenas um número de comparação. Ele deve explicar por que o produto ou serviço tinha aquele valor previsto, qual parcela está exposta ao mercado e quais parcelas permanecem estáveis. Essa decomposição é essencial para validar reajustes e evitar que uma oscilação de um insumo seja aplicada indevidamente sobre mão de obra ou outros componentes.

### Exemplo de reajuste em aditivo

Quando um contrato recebe um aditivo por falta de verba, o reajuste pode ser definido com base em um índice de mercado, como o IPCA. Se o reajuste negociado ficar abaixo do valor previsto, a diferença deve ser considerada Saving: o valor previsto seria lançado no caixa da empresa como custo, e não como penalty.

O cálculo deve manter a evidência do índice, do percentual previsto, do percentual negociado, da base de cálculo e do impacto financeiro efetivo.

Esse Saving não deve ser classificado como penalty. O reajuste previsto por falta de verba seria uma despesa lançada no caixa da empresa; quando a negociação reduz esse impacto abaixo do valor previsto, existe uma economia evitada que deve ser rastreada como Saving, desde que a metodologia e a evidência sejam aprovadas.

### Governança da validação

- **Comprador de Supply Chain** registra a iniciativa e os dados comerciais, mantém as evidências e trata pendências da negociação.
- **BI de Supply Chain** fornece o SPEND e identifica a origem, o período, a versão e os totais de controle da extração.
- **Equipe de Value Delivery** acompanha importações, revisa exceções, prepara o fechamento e concilia o retorno da carga com os resultados.
- **Área requisitante ou Operação** valida o baseline operacional, confirma a implementação e mede qualidade, produtividade e desempenho.
- **Finanças ou Controladoria** valida metodologias, critérios de reconhecimento, câmbio e tratamento de sobreposições e dupla contagem.
- **Equipe responsável pelo Zycus** confirma templates, fases autorizadas, regras de aprovação e evidências de aceitação ou rejeição.
- **Gestão Contratual, Inteligência Técnica, HSE, Compliance, Jurídico e Tax** validam os componentes operacionais e técnicos que lhes cabem.
- **Auditoria** verifica evidências, reprodutibilidade, aprovação e correspondência com a execução.

Nem todo benefício de HSE, Compliance, Jurídico, Tax ou outras áreas precisa ser convertido artificialmente em dinheiro. Quando a natureza do benefício for não financeira, o sistema deve registrar o indicador, a evidência e a validação correspondente sem criar uma conversão monetária sem fundamento.

## Arquivos do fechamento

| Entrega | Conteúdo |
| --- | --- |
| **Benefits Reporting** | Resumo e base detalhada para consulta, com valores mensais, realizado e projeção, acumulado anual e totais em BRL e USD. |
| **Memória de cálculo** | Iniciativa, competência, método e versão, baseline, itens, vínculos de SPEND, câmbio, premissas e justificativas. Pode acompanhar o Benefits Reporting em abas próprias ou em arquivo separado conforme o volume. |
| **Bulk Upload Zycus** | Arquivo na versão do template autorizada para criação ou atualização, com rastreamento de lote e linha para conciliação. |

Os arquivos de uma publicação partem da mesma versão do fechamento. Uma correção cria uma nova versão rastreável. O formato final do Excel, a vigência do câmbio e a elegibilidade por fase do Zycus serão validados com as áreas responsáveis.

### Medição por comprador e área

Cada comprador deve possuir um código único associado à sua pessoa e área de Supply Chain, por exemplo Serviços Operacionais, Energia, Ambiente e outras áreas que serão definidas posteriormente. O sistema deve permitir acompanhar:

- meta anual individual de Saving;
- Saving registrado, aprovado e validado;
- percentual de progresso em relação à meta;
- quantidade e valor por contrato, fechamento e pedido de compra;
- pendências, rejeições, duplicidades e evidências faltantes;
- consolidação por comprador, área, categoria, fornecedor e período.

As metas anuais devem manter ano de referência, versão, códigos do comprador e da área e fonte corporativa utilizada. O acompanhamento de metas é uma capacidade posterior ao primeiro fechamento reproduzível.

### Rastreabilidade mínima

Cada Saving deve ser identificável e rastreável até os documentos e eventos que o originaram, incluindo comprador, área, fornecedor, contrato, fechamento da negociação, pedido de compra, baseline, método de cálculo, moeda, período, evidências, aprovações e eventual registro de exportação para o Zycus. A densidade e a veracidade desses dados são requisitos corporativos, não apenas indicadores de interface.

## Tecnologia proposta

- **Frontend** em React, TypeScript e Vite. A tela inicial é a lista de iniciativas. Cada iniciativa abre sua linha do tempo comercial, financeira e de reporte.
- **Backend** em Node.js, TypeScript e Fastify. Um monólito modular concentra API, validações, regras de cálculo e conciliação, com um processo assíncrono da mesma aplicação para importações e exportações.
- **Banco e arquivos** em PostgreSQL para relações, histórico e resultados, com valores financeiros em `NUMERIC`, e armazenamento corporativo aprovado para originais, evidências e arquivos gerados.
- **Formatos** em Excel/CSV nas fronteiras autorizadas e JSON na API, nos metadados e em artefatos de intercâmbio versionados. JSON serve ao transporte e à rastreabilidade e o PostgreSQL mantém a base operacional.
- **Python e Java** ficam como alternativas condicionadas a uma necessidade concreta. Testar a geração do Excel em TypeScript primeiro. Avaliar Python para o adaptador de planilhas se ele atender um requisito de layout ou desempenho que o teste não consiga cobrir em TypeScript. Reavaliar Java se houver um padrão corporativo aplicável.

## Estado do projeto

O primeiro recorte do Hub está implementado. A tela inicial lista as iniciativas persistidas no PostgreSQL. A aplicação gera os modelos de importação, valida e aplica lotes comerciais e de SPEND, registra resultados mensais, permite revisão e publica versões do Benefits Reporting em Excel.

Em **Iniciativa → Resultados → Ver memória**, o Hub exibe a referência da metodologia, os insumos, as etapas do cálculo, o câmbio, o arredondamento e as origens da negociação e do SPEND. A publicação preserva esses dados no Excel. Correções criam outro resultado com vínculo à versão anterior.

O Zycus tem acompanhamento manual, preparação de dados em planilha e um contrato JSON para um conector autorizado. A planilha de preparação usa o layout do Hub. A homologação do template oficial, da integração corporativa e das metodologias do Ketra segue em aberto. Os cálculos de diferença e reajuste geram resultados para revisão com premissas explícitas, e Cash pode ser registrado com valor declarado e evidência.

- [Arquitetura, fluxograma e modelo de dados](docs/architecture.md)
- [Requisitos complementares](docs/requirements.md) e [segurança](docs/security.md)
- [Dados de referência](data/README.md)

## Executar o Hub localmente

Use Node.js 24, npm e uma instância PostgreSQL para desenvolvimento. Copie `.env.example` para `.env`, ajuste `DATABASE_URL` para o seu banco local e execute os comandos na raiz.

```text
npm ci
npm run db:migrate --workspace backend
npm run build
npm start
```

Acesse `http://127.0.0.1:3000` para abrir a lista de iniciativas e `/health` para conferir o banco. Para desenvolvimento com atualização automática, execute `npm run dev:backend` e `npm run dev:frontend` em terminais separados. A interface Vite encaminha a API para a porta 3000 por padrão.

A tela inicial tem filtros rápidos por situação e vínculo com o Zycus, além de busca e ordenação. Os filtros são mantidos ao sair e voltar à lista durante a navegação. Use `Ctrl+K` ou `⌘+K` para abrir a busca global e acessar módulos e iniciativas pelo nome, código interno ou código Zycus.

A interface usa os azuis do Farol de Contratos e o mesmo [logotipo da Anglo American](https://www.angloamerican.com/media/images/logo-downloads).

Use `npm run typecheck`, `npm test` e `npm run build` para verificar o projeto. Para incluir o teste de integração, configure `VD_TEST_DATABASE_URL` com um PostgreSQL **de teste**. O teste cria um esquema isolado e o remove ao terminar.

A [operação e o contrato do Zycus](docs/operation.md) descrevem o modo corporativo, a configuração de identidade, o armazenamento e a passagem da operação em arquivo para um conector autorizado.
