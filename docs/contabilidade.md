# Contabilidade no Brisa

Use **Contabilidade** no menu principal. Cada CNPJ tem seu plano de contas, seus lançamentos e seus fechamentos. Confira o nome da empresa e a competência no alto da tela antes de começar. Ao trocar de empresa ou mês, clique em **Abrir mês**.

## Preparação pelo administrador

1. Em **Contabilidade**, informe razão social, CNPJ e a primeira competência que o contador vai escriturar. Confira o mês inicial com o escritório antes de criar o livro. Ele e o CNPJ ficam fixos. Para iniciar outro livro, abra **Configuração → Cadastrar outra empresa**.
2. Em **Usuários e permissões**, crie o usuário com perfil **Contabilidade**. Um usuário novo desse perfil começa sem carteira operacional e sem empresas. Para autorizar o trabalho mensal, libere **Classificar e ajustar lançamentos contábeis** e **Fechar e reabrir competências contábeis**. A exportação tem permissão própria.
3. Em **Contabilidade → Configuração**, escolha a empresa e clique em **Liberar neste CNPJ** ao lado do contador. Repita apenas para as empresas que ele atende. Confira as contas sugeridas com o contador. Inclua contas específicas, por exemplo uma para cada banco. Inativar uma conta mantém seu histórico.
4. Em **Distribuir**, filtre por categoria, conta ou centro de custo. Confira os documentos, marque os itens daquela empresa e clique em **Vincular à empresa**. Confirme o CNPJ no resumo. O título, o rateio e as baixas vinculadas seguem juntos, mesmo em meses diferentes. Uma sugestão de CNPJ precisa de confirmação. Repita nos demais livros até esvaziar a lista daquele mês.

Para usuários anteriores à implantação, confira as permissões já concedidas. Se o escritório deve ver somente os livros, mantenha o acesso global desligado, a carteira sem regras e a permissão **Consultar carteira autorizada** bloqueada. A consulta financeira e a consulta aos livros devem estar habilitadas. Os vínculos por CNPJ valem dentro da Contabilidade. A carteira operacional tem configuração própria.

## Rotina do contador

1. **Ajustes**. Na primeira competência, use os saldos do balancete anterior do CNPJ. Marque **Saldo de abertura** e informe o dia 1º e as duas contas patrimoniais. Inclua os saldos anteriores de bancos, direitos e obrigações que se apliquem. A abertura é informada pelo escritório. Os meses seguintes carregam os saldos do livro.
2. **Classificar**. Confira as referências do Financeiro. Agrupe itens com o mesmo tratamento e clique em **Escolher débito e crédito**. Revise as sugestões antes de confirmar. A seleção permite até 500 itens. Use **Ver todos** para rever o que já foi classificado.
3. **Livros e relatórios**. Confira o Diário pela referência do título ou movimento e o Razão pela conta. Compare saldos anteriores e finais no Balancete. Revise a DRE do mês e o Balanço patrimonial. As prévias incluem só as partidas confirmadas. Escolha **Ver relatório** e baixe PDF, Excel ou CSV. Os arquivos incluem todos os valores, mesmo quando ocultos na tela.
4. **Fechamento**. Confira distribuição, classificação e documentos. Marque a confirmação e clique em **Fechar competência**. Feche do mês inicial em diante, em ordem. Consulte o histórico nessa mesma tela.

### Como evitar uma despesa em dobro

Exemplo ilustrativo usando o plano inicial, sujeito à validação do escritório. Uma manutenção de R$ 180 de outubro foi paga em novembro.

| Mês | Registro | Débito | Crédito | Valor |
| --- | --- | --- | --- | ---: |
| Outubro | Conta a pagar | 5.02 Manutenção | 2.01 Fornecedores a pagar | R$ 180,00 |
| Novembro | Saída vinculada | 2.01 Fornecedores a pagar | 1.01 Bancos e caixa | R$ 180,00 |

A despesa aparece uma vez em outubro. Em novembro a quitação reduz o saldo do fornecedor e o do banco. A baixa vinculada identifica o pagamento. Evite repetir o movimento em **Ajustes**. Se uma saída tiver diferença, confira o comprovante antes de classificar a parcela restante.

## Quando for preciso corrigir

- **CNPJ incorreto**. Em um livro aberto, retire as classificações do grupo e peça ao administrador para devolver o grupo à distribuição. Vincule ao CNPJ correto.
- **Ajuste manual incorreto**. Use **Estornar ajuste** e registre o motivo. A partida original permanece no histórico.
- **Origem alterada**. Se o financeiro mudou, confira o documento no Brisa. Uma mudança após o fechamento mantém o livro fechado e gera um aviso. Se for preciso corrigir, reabra do mês mais recente até o afetado, com justificativa. Classifique novamente e refaça os fechamentos em ordem. Se o acesso estiver suspenso por divergência, o administrador precisa revisar.
- **Novo registro em mês fechado**. O administrador precisa identificar a empresa em **Distribuir**. Se o livro de destino estiver fechado, reabra os meses necessários antes de vincular o registro.

A Contabilidade usa os títulos e movimentos válidos do Financeiro. Registros excluídos, dados restritos e comissões ficam fora do livro compartilhado. Considere esse recorte ao comparar os relatórios com o extrato integral. O fechamento vale para o livro contábil e mantém o Financeiro em operação. Os arquivos são para conferência e uso do escritório. O módulo não calcula tributos, processa folha ou transmite escrituração fiscal ou contábil ao SPED.
