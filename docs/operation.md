# Operação do Value Delivery Hub

## Implantação

Prepare um PostgreSQL em UTF-8 com backup e uma conta de aplicação dedicada. Execute as migrações com uma conta autorizada para DDL. O esquema original continua disponível e o Hub usa as tabelas `vd_*`. Para incorporar registros históricos ao catálogo, use a importação comercial com identificação revisada.

Execute `npm ci`, `npm run build`, a migração e `npm start`. O backend serve o frontend compilado e a API na mesma origem. A resposta `/health` informa se o esquema do Hub está acessível. O pacote de implantação precisa incluir `backend/dist`, `frontend/dist`, os manifestos e as dependências de produção. A migração usa os arquivos SQL de `backend/src/db` no repositório.

Em produção, defina `NODE_ENV=production` e configure:

| Variável | Uso |
| --- | --- |
| `PORT` e `HOST` | Porta e interface da API atrás do gateway corporativo. |
| `DATABASE_URL` | Conexão com o PostgreSQL e parâmetros de TLS exigidos pelo ambiente. |
| `VD_STORAGE_DIR` | Diretório persistente no armazenamento aprovado, com acesso restrito ao processo da aplicação. Os XLSX originais usam caminhos derivados do hash do conteúdo. |
| `VD_AUTH_ISSUER`, `VD_AUTH_AUDIENCE`, `VD_AUTH_JWKS_URL` | Emissor, audiência e chaves públicas do provedor corporativo. |
| `VD_APP_ORIGIN` | Origem HTTPS do Hub, incluindo a porta se aplicável. |

O gateway corporativo deve autenticar a sessão, remover cabeçalhos de identidade fornecidos pelo cliente e encaminhar o JWT destinado à API em `Authorization: Bearer`. O backend verifica assinatura, validade, emissor, audiência e perfil. Use uma aplicação corporativa registrada para o Hub e mantenha tokens no gateway, no conector ou no gerenciador de segredos.

Os perfis de aplicativo são `VD.Reader` para consulta, `VD.Buyer` para cadastro, arquivo comercial e resultados, `VD.BI` para SPEND, `VD.Finance` para revisão e fechamento, `VD.Zycus` para envios e retornos e `VD.Admin` para administração. Escopo por área ainda é uma etapa de habilitação corporativa. O primeiro recorte usa perfis no âmbito do ambiente, portanto a população autorizada deve ser definida na homologação. Em modo local, a API só pode iniciar na interface de loopback e usa uma sessão de desenvolvimento.

Acompanhe backups de banco e arquivos, restauração, logs operacionais e espaço de armazenamento. A geração de planilhas e o processamento de uploads são executados pela API nesta entrega. A fila persistente e o worker separado continuam no desenho para a operação com cargas simultâneas maiores.

## Memória de cálculo

Abra **Iniciativas → Resultados → Ver memória** para consultar as entradas, a expressão usada pelo Hub, os valores intermediários, a conversão, a referência metodológica, a revisão e os fechamentos que usaram aquele resultado. O Excel preserva as abas **Memória de cálculo**, **Etapas do cálculo** e **Fontes SPEND** a partir da versão publicada.

Um resultado pode vincular várias linhas de um lote de SPEND aplicado na mesma competência. Os valores dessas linhas são preservados como evidência da origem. A base elegível de cada cálculo é registrada nas premissas do método. Uma linha já vinculada a outro resultado aprovado de mesma categoria e natureza exige revisão de sobreposição. Cada correção gera outro resultado vinculado ao anterior.

A consulta `GET /api/savings/{id}/memory` é autenticada. O campo `memory` contém a captura original para resultados novos. Em um banco já utilizado pelo Hub, execute a migração antes de iniciar a API atualizada. Registros anteriores à captura estruturada mantêm as premissas, as referências existentes e o formato das publicações já emitidas.

## Operação do Zycus

### Manual e por planilha

Abra uma iniciativa, selecione **Zycus** e registre a tentativa. Em uma atualização, vincule o resultado a um fechamento publicado. Depois, registre o retorno observado, o estágio e a aprovação quando disponíveis. A tela de acompanhamento compara o valor recebido com aquele congelado no fechamento, na moeda informada.

O arquivo **Preparação Zycus**, disponível nos fechamentos, exporta os resultados da competência de corte com IDs de origem para conferência. É a base para preencher ou mapear o template corporativo em uso. A operação exata, o layout oficial e a fase elegível devem ser homologados antes da automação de envio.

### Conector autorizado

Um conector pode consumir o contrato do Hub usando um token com `VD.Zycus`:

| Método e recurso | Contrato |
| --- | --- |
| `GET /api/zycus/handoff/{closingId}` | Manifesto `vdh-zycus-handoff-v1`, com competência, versão e linhas da publicação. Valores monetários são strings decimais. |
| `POST /api/zycus/attempts` | Envia `initiativeId`, `operation` (`create` ou `update`), `channel: "connector"` e `externalRef`. Para atualização, inclui `closingId` e `savingId`. A resposta informa o ID da tentativa. |
| `POST /api/zycus/attempts/{id}/events` | Envia `externalRef`, `state` (`submitted`, `accepted`, `rejected` ou `verified`), `note` e, conforme o retorno, `zycusCode`, `stage`, `approval`, `currency` e `amount`. |

Reenvie a mesma chave de correlação e o mesmo conteúdo em retries. Uma resposta rejeitada exige uma tentativa nova, com outra chave. O conector fica responsável pelo mapeamento, pela operação autorizada no Zycus e pela devolução da evidência. O Hub registra o ciclo e os valores, e o contrato ainda precisa ser homologado com o ambiente Zycus da empresa.
