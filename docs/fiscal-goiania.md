# NFS-e de aluguéis em Goiânia

O administrador configura uma vez em **Integrações → Configuração NFS-e → Automação de aluguéis**. O financeiro continua operando em **Contas a receber**. Apenas os contratos selecionados participam da automação.

## 1. Escolha a operação com a contabilidade

| Regra por contrato | Tomador e destinatário do e-mail | Valor da nota | Requisitos |
| --- | --- | --- | --- |
| Administração do imóvel | Proprietário | Taxa do Brisa para o empreendimento e a competência, aplicada só ao aluguel | Serviço do grupo 17.12. No contrato Brisa, selecione o proprietário ativo. No Widesys, o contrato precisa identificar um proprietário com 100%. |
| Locação própria residencial ou comercial | Inquilino único | Aluguel do imóvel | Contrato Widesys com o CNPJ emitente como proprietário de 100%, imóvel identificado em Goiânia e endereço completo. |

**Exemplo fictício.** Em uma cobrança de R$ 1.300 com R$ 100 de IPTU e R$ 200 de condomínio, o aluguel é R$ 1.000. Com taxa hipotética de 8%, a administração geraria uma nota de R$ 80 para o proprietário. Na locação própria seriam R$ 1.000 para o inquilino. Escolha uma única regra por contrato.

**O faturamento pode emitir antes do pagamento.** Confirme o momento de emissão com a contabilidade. Se a operação só admite emissão no recebimento, mantenha o contrato desmarcado até validar o fluxo aplicável.

## 2. Prepare a implantação

1. Faça backup consistente do banco e aplique o esquema da versão. Cadastre o emitente e o certificado fiscal na Focus NFe. Guarde os segredos no ambiente protegido do serviço. Não envie certificados, senhas ou tokens por chat nem os coloque no repositório.
2. **Administração.** Para o fluxo municipal ISSNet, solicite liberação do webservice e do lote RPS. Confirme a série e o próximo número livre da declaração de prestação de serviço (DPS). Use o produto NFS-e padrão, layout nacional e `/v2/nfsen`, com a opção de ambiente nacional desmarcada nessa configuração. Confira a elegibilidade do regime no [guia de Goiânia da Focus](https://focusnfe.com.br/guides/nfse/municipios-integrados/goiania-go/).
3. **Locação própria.** O código 99.03.01 exige autorização pela Sefin Nacional. Confirme com a Focus o acesso separado, o suporte aos campos do imóvel e a disponibilidade efetiva em produção. Até lá, mantenha essa modalidade bloqueada. Consulte os [itens 16.1 a 16.6 das perguntas frequentes da NFS-e](https://www.gov.br/nfse/pt-br/perguntas-frequentes) e os [campos da DPS de homologação](https://campos.focusnfe.com.br/nfse_nacional_homologacao/EmissaoDPSXml.html).
4. Em **Integrações → E-mail e WhatsApp**, um administrador ativo deve habilitar o e-mail, cadastrar o remetente autorizado e salvar a chave do Resend. Revise as demais automações antes de liberar o envio global. O envio fiscal independe da régua de cobrança.

| Variáveis do serviço Brisa | Uso |
| --- | --- |
| `FISCAL_FILA_ATIVA=1` | O processo Node.js persistente consulta a fila a cada 30 segundos. Recrie o serviço após alterar o ambiente. |
| `SICOOB_BOLETOS_ALUGUEL=0` | Controle separado da emissão bancária. Só mude para `1` após habilitar um convênio único de produção e validar a rotina LIQUI. O usuário com permissão ainda precisa confirmar a emissão de cada boleto. |
| `FOCUS_NFSE_TOKEN_HOMOLOGACAO` e `FOCUS_NFSE_TOKEN_PRODUCAO` | Credenciais da configuração geral, cada uma em seu ambiente. |
| `FOCUS_NFSE_LOCACAO_TOKEN_HOMOLOGACAO` e `FOCUS_NFSE_LOCACAO_TOKEN_PRODUCAO` | Credenciais adicionais da locação própria com autorização nacional. |
| `FISCAL_EMISSAO_PRODUCAO` e `FISCAL_LOCACAO_PRODUCAO` | Inicie ambas em `0`. Após homologar, a administração exige a primeira em `1`. A locação própria exige ambas em `1`. |
| `AUTOMACOES_CHAVE` e `AUTOMACOES_ENVIO_HABILITADO=1` | Proteção dos segredos e liberação do envio em produção. Preserve a chave existente. Em primeira instalação, use uma chave aleatória de 32 bytes em Base64. |

## 3. Configure e homologue

Antes de ativar, abra **Completar dados do Widesys**. Pesquise pelo nome, confira o identificador e preencha somente os dados faltantes. Os complementos são locais e exclusivos das notas. Uma nova captura que preencha o campo terá preferência. Para um proprietário cadastrado no Brisa, use **Cadastros → Pessoas e empresas → Detalhes → Editar cadastro → Endereço para NFS-e**. Salvar o cadastro não dispara uma nota.

1. Em **Configuração NFS-e**, escolha **Homologação**. Informe razão social, CNPJ numérico, inscrição municipal, regime, códigos tributários, NBS, IBS/CBS, tributos aproximados e numeração DPS. Habilite a transmissão de teste e clique em **Salvar configuração**. Após a primeira reserva, CNPJ e série ficam fixos e a numeração não pode retroceder.
2. Em **Automação de aluguéis → Regras por contrato**, marque os contratos autorizados. Confira nome, CPF/CNPJ, endereço, CEP e e-mail único do tomador. Indique se é consumidor final. Informe o código IBGE de sete dígitos do tomador quando o cadastro não identificar Goiânia. Para locação própria, preencha também indicador da operação, CST e classificação IBS/CBS específicos.
3. **Salvar sem ativar** guarda as regras e desliga a automação. Para testar, revise a seleção, marque a confirmação e clique em **Ativar homologação**. A homologação transmite dados ao provedor, sem validade fiscal e sem e-mail ao cliente. O financeiro permanece real. Não crie cobranças ou baixas fictícias no caixa da empresa.
4. Acompanhe a fila na configuração e o histórico em **Financeiro → Notas fiscais**. Valide com a contabilidade uma nota automática autorizada em estado `TESTADA` para **cada combinação de operação e consumidor final** usada na mesma base do Brisa. Repita após mudanças fiscais relevantes. Uma nota manual, sozinha, não libera a automação.

### Matriz de homologação

| Caso | Resultado esperado |
| --- | --- |
| Administração em contrato Brisa ou Widesys | Proprietário correto, taxa da competência e valor sem IPTU ou condomínio. |
| Locação própria residencial e comercial | Testar separadamente. Conferir inquilino, endereço do imóvel, aluguel, código 99.03.01 e NBS correspondente. |
| Cobrança faturada e depois quitada | Uma nota por cobrança, emitente e ambiente. Nenhuma entrada adicional no caixa pela emissão. |
| Contrato desmarcado, cobrança comum ou baixa parcial isolada | Nenhuma nova emissão por esse evento. |
| Dados insuficientes ou composição divergente | Emissão bloqueada. Verificar o motivo na fila quando houver evento. |
| Aviso bancário, liquidação conciliada e repetição do retorno | Simular em testes isolados. Só a primeira liquidação elegível gera o evento. Não movimentar dinheiro para testar. |

## 4. Ative e opere

Clique em **Pausar**, confira as pendências e solicite a liberação do servidor para as modalidades aprovadas. Selecione **Produção**, confirme a homologação e a autorização real, habilite a transmissão e salve. Revise os contratos, confirme e clique em **Ativar em produção**. Acompanhe a primeira operação real até a autorização e a aceitação do e-mail pelo Resend.

- **Nova cobrança.** Em **Financeiro → Contas a receber → Nova conta a receber**, escolha o contrato, informe o total e marque **Esta cobrança inclui aluguel**, mesmo sem repasses. Separe IPTU e condomínio já incluídos no total. Para contrato Widesys, selecione o empreendimento. Não misture juros, multa ou outros repasses sem campo próprio.
- **Quitação.** A baixa integral no Brisa também pode iniciar a emissão, inclusive de título Widesys com aluguel identificado e composição comprovada. Vale o primeiro evento elegível. Sua data é a competência fiscal da DPS. O mês do aluguel aparece na descrição. Não há varredura retroativa de títulos já quitados.
- **Sicoob.** Configure a integração e [agende a consulta do retorno LIQUI](../DEPLOY.md#confirmação-de-pagamento-e-cron) separadamente. A fila fiscal não consulta o banco. A emissão de boletos atende novos aluguéis de contratos nativos do Brisa. O retorno de produção precisa liquidar e conciliar o boleto. Não registre outra baixa após o aviso do banco. Nos contratos importados do Widesys, a automação fiscal usa o faturamento de uma nova conta no Brisa ou a quitação registrada no Brisa. Boletos externos sem vínculo bancário não geram baixa automática.
- **E-mail.** Após autorização em produção, o Brisa confere o destinatário e envia o número e o link seguro da nota ao tomador. A aceitação pelo Resend não comprova entrega ou leitura.

## 5. Resolva exceções sem duplicar

| Situação | Ação do administrador |
| --- | --- |
| Pendência de cadastro | Corrija a origem, confira a regra ativa, marque a confirmação e clique em **Revalidar** na mesma cobrança. |
| Processando, resposta incerta ou falta de link | Acompanhe a consulta da referência original. Uma falha de conexão ou um 404 isolado não justifica outra nota. |
| Rejeição, cancelamento ou divergência após transmissão | Confira a referência na Focus com a contabilidade. Não crie outro lançamento. Cancelamento e substituição seguem o canal do autorizador. |
| E-mail incerto | Confira a aceitação no Resend antes de qualquer ação. A fila suspende o reenvio automático. |
| Interromper a operação | Clique em **Pausar**. Pedidos já enviados ao provedor ainda podem ser concluídos. Confira a fila antes de reativar. |

O fluxo manual de serviços continua com rascunho, aprovação e confirmação. Evite usá-lo para cobranças já encaminhadas à automação. Esta implantação atende um emitente, tomador brasileiro identificado e operações suportadas em Goiânia. MEI, regimes especiais, retenções, deduções, copropriedade, múltiplos emitentes e NF-e de mercadorias ficam fora do escopo. Testes locais não comprovam credenciamento nem homologação fiscal real.
