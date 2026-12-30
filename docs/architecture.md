# Arquitetura proposta do Value Delivery Hub

A arquitetura cobre o cadastro permanente de iniciativas, o fechamento mensal e a rastreabilidade até o Zycus. O SAP é a referência de compras, o BI de Supply Chain fornece o SPEND e o Zycus mantém o reporte corporativo. O Hub reúne essas evidências, aplica as metodologias aprovadas e preserva a versão de cada resultado.

O desenho parte dos [requisitos do README](../README.md) e da descoberta do Ketra mantida na área de trabalho de análise. O [esquema existente](../backend/src/db/schema.sql) é a base do protótipo. Ele ainda representa savings como comparação entre dois valores e o modelo abaixo é conceitual, anterior às migrações.

O primeiro recorte implementado usa um [esquema aditivo](../backend/src/db/hub.sql) para cadastro, lotes, resultados, fechamentos e tentativas do Zycus. A [operação](operation.md) identifica as integrações disponíveis e as etapas de homologação da implantação corporativa.

## Stack recomendada

| Camada | Escolha inicial | Responsabilidade |
| --- | --- | --- |
| Frontend | React, TypeScript e Vite | Cadastro e consulta de iniciativas, prévia de importações, pendências, fechamento, auditoria e acompanhamento Zycus. |
| API | Node.js, TypeScript e Fastify | Contratos HTTP, autenticação, autorização por área e perfil, regras de negócio e consultas. |
| Processamento assíncrono | Worker TypeScript da mesma aplicação | Ler lotes grandes, validar arquivos, executar cálculos, reconciliar dados e gerar arquivos. A API informa o andamento por lote. |
| Persistência | PostgreSQL e SQL | Entidades relacionais, histórico, versões, restrições de integridade, reconciliação e transações. |
| Arquivos | Armazenamento corporativo aprovado | Originais, evidências, relatórios, templates, arquivos de carga e retornos. O banco guarda metadados, hash e referência de acesso. |
| Intercâmbio | JSON versionado na API, Excel ou CSV nas trocas autorizadas | Contratos de API, manifesto da publicação e metadados. `JSONB` pode preservar conteúdo bruto e mensagens de validação. Campos usados para relacionar, somar ou reconciliar ficam em colunas relacionais. |

O ponto de partida é um **monólito modular** com frontend, API e worker no mesmo repositório. API e worker compartilham contratos e módulos. Uma fila persistente de trabalhos pode começar no PostgreSQL. Cada trabalho registra lote, operação, versão de entrada, estado, tentativas e erro. Um reenvio do trabalho reutiliza sua chave de idempotência e uma nova tentativa de negócio mantém vínculo com a execução anterior. Um serviço de fila separado pode ser avaliado quando volume, duração ou operação justificarem.

**TypeScript** aproveita a base existente e mantém validação, cálculo, testes e integrações sob a mesma linguagem. **Python** é uma alternativa para leitura ou renderização de planilhas se um teste com a referência de outubro comprovar vantagem em fidelidade, volume ou manutenção. Nesse cenário, o adaptador recebe dados já calculados e um contrato versionado. **Java** é viável se houver um padrão corporativo obrigatório ou uma integração que o favoreça. Hoje, o repositório e o fluxo conhecido favorecem manter TypeScript. **JSON** é o formato de intercâmbio, com validação em tempo de execução na entrada da API e dos adaptadores.

A escolha da biblioteca de Excel depende de um teste com o fechamento real. O teste deve conferir formatação, fidelidade de datas e valores, expansão da base, fórmulas de apresentação válidas, resumo atualizado ao abrir e tempo de emissão com um lote representativo. Tabela dinâmica ou resumo gerado pelo Hub são alternativas de apresentação a comparar com o arquivo de referência.

## Fluxo operacional proposto

```mermaid
flowchart TD
    Buyer["Comprador envia um Excel comercial"] --> Ingest["Validar e registrar iniciativas e negociações"]
    Ingest -->|Válido| Register["Cadastro permanente e histórico de versões"]
    Ingest -->|Inconsistência| FixInput["Pendência com aba, linha e motivo"]
    FixInput -->|Nova versão do arquivo| Ingest

    BI["BI entrega extração de SPEND"] --> Spend["Validar e versionar o SPEND"]
    Spend -->|Válido| Match["Selecionar contribuições elegíveis por competência"]
    Spend -->|Inconsistência| FixSpend["Pendência devolvida ao BI"]
    FixSpend -->|Nova extração| Spend

    Register --> Match
    Rules["Catálogo de métodos e regras aprovadas"] --> Match
    Match -->|Vínculo ausente, ambíguo ou sobreposto| Review["Revisar evidências e vínculo"]
    Review -->|Evidência ou correção registrada| Match
    Match -->|Evidência suficiente para o método| Calc["Executar e registrar cálculo mensal"]
    Calc --> Validate["Validar resultado e elegibilidade"]
    Validate -->|Correção requerida| Review
    Validate -->|Validado| Close["Publicar versão do fechamento"]

    Close --> Benefits["Benefits Reporting mensal e acumulado"]
    Close --> Audit["Memória de cálculo com SPEND utilizado"]
    Close -->|Operação e fase autorizadas| Bulk["Gerar Bulk Upload Zycus"]
    Bulk --> Send["Operador executa a carga autorizada"]
    Send --> Response["Registrar retorno por linha"]
    Response -->|Rejeição ou divergência| Resolve["Resolver pendência e vincular nova tentativa"]
    Resolve -->|Corrigir mapeamento ou arquivo| Bulk
    Resolve -->|Corrigir resultado de origem| Review
    Response -->|Aceite ou evidência de consulta| Reconcile["Conciliar valores, estágio e aprovação"]
    Register --> View["Tela inicial e histórico da iniciativa"]
    Close --> View
    Reconcile --> View
```

### Entrada comercial e SPEND

- O comprador entrega **um arquivo**, inicialmente com as abas **Iniciativas** e **Negociações**. A primeira tem uma linha por iniciativa e a segunda uma por item negociado. Uma referência no arquivo liga as abas. Em atualizações, o sistema exige a identidade interna ou um vínculo externo já verificado. O título ajuda a localizar registros para revisão.
- O BI entrega o SPEND em fluxo independente, com sistema de origem, escopo, granularidade, período, data de extração, filtros, moeda e totais de controle. O Hub guarda a versão da extração empregada em cada fechamento.
- A importação preserva original, layout, lote, aba e posição das linhas. A prévia mostra registros novos, atualizações, duplicidades e erros. Reenviar os mesmos bytes no mesmo fluxo e escopo identifica o conteúdo já processado. Uma correção cria um novo lote vinculado ao anterior. A regra operacional de aceitação parcial será validada por tipo de entrada.
- As regras verificam cabeçalhos, catálogo de tipos, campos condicionais, códigos, moedas, período, formatos e consistência entre abas. Um erro deve identificar campo, linha, motivo e ação de correção quando conhecida. Planilhas de origem são tratadas como dados, com macros e vínculos externos desabilitados na leitura. Textos de entrada são gravados como texto ao gerar o Excel.
- O rol de iniciativas inclui registros ativos, encerrados, cancelados e ainda sem cálculo. As permissões se aplicam ao escopo de consulta, e os filtros da tela preservam a possibilidade de localizar o histórico completo de uma iniciativa.

### Cálculo e validação

1. O worker fixa as versões da iniciativa, dos itens negociados, do SPEND, da metodologia, do baseline e do câmbio aplicável. A competência representa o mês de reconhecimento segundo a regra aprovada. A seleção de registros usa as chaves e o período definidos para o método.
2. O catálogo mantém **categoria do benefício** (EBITDA, Cash ou Value Protection), **método** (baseline, MPAT, orçamento, reajuste, prazo de pagamento ou outro aprovado) e os **campos exigidos** em dimensões próprias. A versão do método define fórmula, parâmetros, vigência, arredondamento, necessidade de SPEND e critérios de elegibilidade.
3. Cada contribuição registra referência, quantidade ou valor elegível, contrato/PO/item aplicável, fonte, moeda, competência e justificativas. Um mesmo AAPRJ pode ter mais de um tipo de saving. O sistema sinaliza sobreposições para revisão conforme o escopo e a metodologia de cada contribuição antes de consolidar.
4. O cálculo gera resultado mensal, realizado ou projetado, com memória de cálculo e evidência. Uma correspondência ambígua fica pendente de revisão. Os valores e a base precisam ser comparáveis em escopo, unidade, moeda e período.
5. O revisor previsto no fluxo valida o resultado. Finanças valida a metodologia, a classificação e o tratamento de moeda quando aplicável, e a área operacional atesta a entrega conforme a regra. Uma correção após validação preserva o resultado publicado e cria uma versão vinculada ou um evento compensatório.

### Fechamento e Excel

A publicação fixa a lista de resultados selecionados, as versões utilizadas e a competência de corte. O acumulado anual relaciona as versões mensais utilizadas. Quando houver mais de uma versão aprovada de um resultado, a publicação identifica explicitamente qual entrou no agregado. Cada reemissão guarda vínculo com a publicação anterior.

| Saída | Composição |
| --- | --- |
| **Benefits Reporting** | `Resumo` e base detalhada no padrão visual de outubro, colunas mensais, realizado, projeção, acumulado e totais em BRL e USD. O resumo usa todo o conjunto publicado segundo seus filtros. |
| **Memória de cálculo** | Referência, fórmula e versão, premissas, câmbio e SPEND utilizado. Agregar por contrato, PO, item ou período quando a regra permitir, preservando os vínculos que possibilitam consultar o detalhe. |
| **Bulk Upload Zycus** | Template e fase autorizados com os campos e valores elegíveis para a operação. A linha exportada aponta para os mesmos resultados publicados utilizados no relatório, com mapeamento auditável de campos e conversões. |

As regras de Savings são executadas no backend com aritmética decimal. As fórmulas do Excel apresentam e conferem valores já consolidados, como somas mensais e conversões conforme os parâmetros da publicação. A emissão verifica totais da base e do resumo, erro em fórmulas e inclusão de novas linhas. O relatório de outubro é referência de apresentação, e a taxa histórica usada naquela planilha precisa ser confrontada com a política de câmbio do fechamento.

### Ciclo Zycus

1. Separar a geração para **criação de iniciativas** da **atualização de valores mensais**. Identificar ambiente, operação, fase, layout, campos obrigatórios, regras de realizado versus projeção e forma de anexar evidência com a equipe do Zycus.
2. Registrar arquivo gerado, versão de template, competência, publicações de origem, totais de controle e vínculo de cada linha a um ou mais resultados. A primeira etapa prevê geração pelo Hub e envio por operador autorizado.
3. Capturar a tentativa de envio e o retorno oficial por linha quando disponível. Associar o código AAPRJ a partir de retorno ou conferência autorizada. Um código já verificado pode apoiar cargas futuras da mesma iniciativa.
4. Conciliar o código, competência, tipo de valor, categoria, moeda e valor retornado conforme a regra de tolerância aprovada. Exibir em separado **situação da linha de carga**, **estágio e aprovação no Zycus** e **resultado da conciliação**. Rejeições e divergências mantêm motivo, evidência e vínculo com cada nova tentativa.

## Modelo lógico de dados

Os nomes são propostas de entidades. Chaves comerciais, granularidade do SPEND, escalas decimais e regras de unicidade serão confirmadas com os arquivos e as metodologias aprovadas.

| Grupo | Entidades e granularidade |
| --- | --- |
| Identidade | `iniciativa` tem ID interno estável. `versao_iniciativa` guarda responsável, área, situação e atributos vigentes. `referencia_externa` liga a iniciativa a um código de sistema, ambiente e tipo, com evidência de correspondência. Compradores, áreas, fornecedores, contratos, pedidos e itens têm referências próprias conforme seus sistemas de origem. |
| Comercial | `item_negociado` tem identidade dentro da iniciativa. `versao_item_negociado` guarda as referências de contrato, PO, item, material, fornecedor, vigência, moedas, valores, índices, prazos e evidências aplicáveis. O vínculo com as linhas importadas registra o que mudou e de onde veio. |
| Origem e importação | `arquivo_fonte` guarda metadados, hash e referência de armazenamento. `lote_importacao` e `linha_fonte` identificam layout, escopo, aba, número da linha, conteúdo bruto, resultado da validação e vínculos com entidades criadas ou atualizadas. |
| SPEND | `versao_spend` representa uma extração validada com período, versão, filtros e totais. `linha_spend` preserva a granularidade da origem, contrato, PO, item, fornecedor, material ou serviço, datas, moedas, valores e origem. |
| Metodologia | `beneficio` representa uma contribuição de negócio da iniciativa. `metodo_versao`, `baseline_versao` e `taxa_cambio` registram premissas e versões com vigência, fonte e aprovação conforme o caso. |
| Cálculo | `execucao_calculo` identifica competência, versões fixadas e estado do processamento. `resultado_calculo` é uma contribuição de um benefício em uma competência, com valores, tipo realizado ou projetado, revisão e memória. `contribuicao_spend` liga resultados às linhas de SPEND efetivamente consideradas, com critérios, quantidade ou valor aplicado e justificativa de alocação. |
| Fechamento e saídas | `fechamento_versao` identifica período de corte e versão publicada. `item_fechamento` referencia cada resultado selecionado. `arquivo_saida`, `linha_saida` e `vinculo_linha_resultado` ligam o arquivo, a aba e a linha a um ou mais itens de fechamento. |
| Zycus | `tentativa_carga` liga a operação autorizada ao arquivo. `retorno_carga` e suas linhas preservam evidência, código recebido, estado, resultado e motivo. `conciliacao_zycus` vincula linha enviada, retorno, valores comparados, aprovação observada e pendências. |
| Governança | `evidencia`, `revisao` e `evento_auditoria` registram documento, ator, data, ação, motivo e referências anteriores e posteriores. Metas futuras usam uma entidade versionada por comprador ou área, ano e fonte. |

```mermaid
erDiagram
    INICIATIVA ||--o{ VERSAO_INICIATIVA : possui
    INICIATIVA ||--o{ REFERENCIA_EXTERNA : vincula
    INICIATIVA ||--o{ ITEM_NEGOCIADO : possui
    ITEM_NEGOCIADO ||--o{ VERSAO_ITEM_NEGOCIADO : versiona
    INICIATIVA ||--o{ BENEFICIO : possui
    BENEFICIO ||--o{ RESULTADO_CALCULO : produz
    EXECUCAO_CALCULO ||--o{ RESULTADO_CALCULO : registra
    METODO_VERSAO ||--o{ RESULTADO_CALCULO : rege
    VERSAO_SPEND ||--o{ LINHA_SPEND : contem
    LINHA_SPEND ||--o{ CONTRIBUICAO_SPEND : fundamenta
    RESULTADO_CALCULO ||--o{ CONTRIBUICAO_SPEND : detalha
    FECHAMENTO_VERSAO ||--o{ ITEM_FECHAMENTO : publica
    RESULTADO_CALCULO ||--o{ ITEM_FECHAMENTO : integra
    FECHAMENTO_VERSAO ||--o{ ARQUIVO_SAIDA : gera
    ARQUIVO_SAIDA ||--o{ LINHA_SAIDA : contem
    LINHA_SAIDA ||--o{ VINCULO_LINHA_RESULTADO : rastreia
    ITEM_FECHAMENTO ||--o{ VINCULO_LINHA_RESULTADO : fundamenta
    ARQUIVO_SAIDA ||--o{ TENTATIVA_CARGA : acompanha
    TENTATIVA_CARGA ||--o{ RETORNO_CARGA : recebe
    LINHA_SAIDA ||--o{ CONCILIACAO_ZYCUS : concilia
    RETORNO_CARGA ||--o{ CONCILIACAO_ZYCUS : evidencia
```

A trilha pesquisável liga **arquivo e linha comercial → iniciativa e versão → negociação → versão e linha de SPEND → metodologia e execução → resultado mensal → fechamento e linha de saída → retorno e conciliação no Zycus**.

### Regras de integridade

- Identificadores comerciais são texto para preservar zeros iniciais. Uma chave normalizada mantém a referência ao valor bruto. A identidade externa é validada por sistema e ambiente, e chaves de compra ambíguas seguem para revisão.
- Valores monetários, índices, quantidades fracionárias e câmbio usam precisão decimal no PostgreSQL e na aplicação. A API envia valores decimais como strings com moeda ou unidade. O catálogo define precisão e arredondamento por metodologia. Competências são datas sem horário, e timestamps de eventos registram instante e fuso de apresentação.
- A unicidade de resultados considera identidade do benefício ou contribuição, competência, natureza do valor e revisão. A soma de várias linhas de uma iniciativa depende das regras de classificação e alocação aprovadas.
- Publicações e artefatos mantêm versões, referências e totais de controle. A gravação de um resultado ou publicação é transacional. Reprocessamentos são tolerantes a falhas, e alterações concorrentes em rascunhos verificam a versão antes de sobrescrever.
- Guardar o valor que foi exportado e o recebido, com moeda, data, fase, categoria e evidência. Registrar as linhagens do realizado e da projeção separadamente, inclusive quando uma projeção é sucedida por um realizado na mesma competência.

## Interface e operação

- **Iniciativas** é a página inicial, com pesquisa por código interno ou AAPRJ, comprador, área, situação e filtros por competência. O detalhe mostra cadastro, itens negociados, histórico de uploads, SPEND utilizado, cálculo, aprovações, relatórios e acompanhamento Zycus.
- **Importações** mostra lotes comerciais e de SPEND, validações por linha, totais e reprocessamentos. **Fechamentos** mostra a prévia, resultados e versões publicadas com acesso aos arquivos.
- **Acompanhamento Zycus** reúne operações disponíveis, lotes, retornos, divergências e evidências de aprovação. A mesma informação aparece no detalhe da iniciativa com a competência correspondente.

### Contratos da API

Consultas de iniciativas, importações e fechamentos usam filtros e paginação no servidor. O envio de arquivo e a solicitação de cálculo ou exportação retornam um identificador de lote ou trabalho. O frontend usa esse identificador para consultar o andamento, os totais e as pendências depois de recarregar a página. Aprovar, publicar, corrigir e reconciliar são operações explícitas, com validação da versão esperada e registro do responsável.

### Implantação e controles

O navegador acessa a API. A API e o worker acessam o PostgreSQL e o armazenamento corporativo. O worker pode ser implantado como processo separado com o mesmo código e configuração da aplicação. A política de identidade, retenção, segredos e acesso aos arquivos segue o ambiente aprovado por TI.

Permissões são verificadas na API para consulta, upload, validação, publicação e download. O desenho prevê revisão por pessoa diferente de quem submeteu quando exigido pelo fluxo. A interface tem como alvo WCAG 2.2 AA para formulários, filtros, tabelas e mensagens de validação.

Os logs técnicos têm ID de correlação do lote à exportação, tempo, contagem e código de erro. Os eventos de negócio são atribuíveis e preservam histórico. A operação acompanha rejeições, duplicidades, divergências, atrasos e tentativas de reenvio, com ambientes separados e restauração testada. Ver a [lista de segurança](security.md) para os pontos de implantação e autorização.

## Decisões antes da implementação

| Dúvida a fechar | Evidência ou teste |
| --- | --- |
| Granularidade comercial e vínculo com o SPEND | Reproduzir um caso com mais de um tipo de saving e um vínculo ambíguo. Validar chaves, estornos, período e tratamento de sobreposição com BI e Finanças. |
| Fórmulas e reconhecimento | Identificar baseline, quantidades, método, versão, câmbio, realizado e projeção e conferir os valores mensais e acumulados com evidência. Recuperar a saída bruta da execução de outubro e documentar os ajustes manuais. |
| Relatório e biblioteca Excel | Provar, com um arquivo de referência autorizado, que o resumo e a base abrem formatados e conferem entre si. Testar inclusão de linhas novas, fórmulas sem erros e desempenho com volume representativo. |
| Contrato Zycus | Obter os templates vigentes de criação e atualização, a fase autorizada, o tratamento de anexos e exemplos de retorno aceito, parcial ou rejeitado. |
| Histórico de iniciativas | Definir a fonte inicial do catálogo e como verificar vínculos históricos, versões e registros sem código Zycus antes da migração. |
| Operação e acessos | Definir escopo por área, papéis, limites do lote, aceitação parcial, retenção, armazenamento e identidade corporativa com os responsáveis. |

A sequência recomendada começa pelo caso histórico conhecido. Em seguida, passa pela importação versionada e pelo cadastro permanente, pelo primeiro método financeiro validado e pelo fechamento com Benefits Reporting e memória de cálculo. Depois, acrescenta geração e conciliação Zycus para a operação autorizada, com homologação paralela antes da transição do Ketra.
