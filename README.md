# SENTINELA · Rede & Ativos

Central interna de **inventário de TI, descoberta automática de dispositivos, mapa vivo da rede e helpdesk** do **SuperMercado Dona Novinha — Itacoatiara/AM**.

Aplicação local, sem serviços externos e sem dependências de nuvem: roda em um computador da loja e pode ser acessada pelos demais equipamentos da rede interna pelo navegador.

> **Desenvolvido pela InforSegNetwork** — CNPJ 27.065.914/0001-97  
> Desenvolvedor sênior: **Antônio Alberto Sena dos Santos** · Contato: **inforsegnetwork@gmail.com**

---

## Visão geral

- **Inventário completo** de desktops, notebooks, celulares, tablets, CFTV, servidores, switches, roteadores, impressoras e nobreaks, com **número patrimonial automático** (por exemplo `PC 0000001` e `IMP 0000001`).
- **QR code por equipamento** com os dados do ativo e **etiqueta patrimonial de 8 × 8 cm** pronta para impressão, com o número acima do QR code.
- **Descoberta automática** da rede local com ICMP, tabela ARP, DNS reverso, portas TCP comuns e identificação de fabricante pelo MAC (OUI).
- **Mapa interativo** com dispositivos online/offline, agrupamento por setor ou tipo, zoom, arraste, filtros e busca.
- **Painel operacional** com disponibilidade da frota, alertas de CFTV, garantias, manutenção e atividade recente.
- **Suprimentos de TI** com cadastro de fornecedores, tipos de produto/serviço oferecidos e histórico consolidado de compras com valores e notas fiscais.
- **Helpdesk** com link público de abertura, acompanhamento por código ou e-mail, prazo de 48 horas, prioridade, histórico de interações com fotos e comprovante em PDF.
- **Agenda do dia** para programar manutenções, instalações, vistorias e serviços planejados da equipe, com visão semanal, linha do tempo e acompanhamento de status.
- **Paleta de comandos** (`Ctrl+K`) para navegar e executar ações sem tirar as mãos do teclado.
- **Backup e restauração** completos pela interface, com cópia de segurança automática antes de importar.
- **Dois níveis de acesso**: administrador e usuário.
- **Auditoria** de acessos, alterações de ativos, importações, fornecedores, compras, chamados, backup e configurações.
- **Interface futurista** com a identidade visual do SuperMercado Dona Novinha — tema claro em branco e vermelho, com dourado e prata como apoio — e o logotipo da loja integrado à aplicação. **Tema escuro** opcional e **menu lateral recolhível** para ampliar a área de operações. Layout responsivo para desktop e celular.

### Prévia

| Painel | Mapa da rede |
|---|---|
| ![Painel](docs/preview-dashboard.png) | ![Mapa](docs/preview-mapa.png) |

| Inventário | Celular |
|---|---|
| ![Ativos](docs/preview-ativos.png) | ![Mapa no celular](docs/preview-mobile-mapa.png) |

| Fornecedores de TI | Histórico de compras |
|---|---|
| ![Fornecedores](docs/preview-fornecedores.png) | ![Compras](docs/preview-compras.png) |

| Ferramentas de rede | Ping na internet |
|---|---|
| ![Ferramentas](docs/preview-ferramentas.png) | ![Ping](docs/preview-ping.png) |

| Teste de velocidade |
|---|
| ![Velocidade](docs/preview-velocidade.png) |

| Tema escuro | Menu recolhido |
|---|---|
| ![Tema escuro](docs/preview-tema-escuro.png) | ![Menu recolhido](docs/preview-menu-recolhido.png) |

> Capturas reais da aplicação, com a identidade visual do SuperMercado Dona Novinha (branco, vermelho, dourado e prata). O inventário inicia vazio; as imagens de fornecedores e compras usam apenas dados de demonstração. Os números de latência e velocidade variam conforme a conexão do servidor no momento do teste.

---

## Requisitos

- **Python 3.11 ou superior** (testado em Python 3.13 no Windows).
- **Git** instalado e disponível no `PATH` (usado apenas nas atualizações automáticas; o sistema inicia normalmente sem ele).
- Windows 10/11, Linux ou macOS.
- Navegador moderno (Edge, Chrome, Firefox).
- Para descoberta: estar conectado à mesma rede dos equipamentos que serão varridos.

Bibliotecas Python (instaladas automaticamente pelo `iniciar.bat`):

```text
fastapi
uvicorn[standard]
fpdf2
segno
```

---

## Como iniciar

### Opção 1 — Windows (recomendado)

Dê dois cliques em **`iniciar.bat`**.

O script:

1. verifica se o Python está disponível;
2. instala as dependências na primeira execução;
3. inicia o servidor em `http://127.0.0.1:8080`;
4. abre o navegador automaticamente.

### Opção 2 — linha de comando

```powershell
cd sentinela
python -m pip install -r requirements.txt
python run.py
```

Para não abrir o navegador automaticamente:

```powershell
python run.py --no-browser
```

Para usar outra porta:

```powershell
python run.py --port 9000
```

### Atualizações automáticas via Git

O SENTINELA verifica atualizações **a cada inicialização**, antes de subir o servidor, usando o repositório:

```text
https://github.com/profalberto/sentinela.git
```

O fluxo é automático e seguro:

1. Executa `git fetch` no repositório local (com tempo limite, sem pedir senha no terminal).
2. Se houver uma atualização linear e não houver alterações locais em arquivos versionados, aplica `git merge --ff-only` (fast-forward).
3. Se a pasta ainda não for um repositório Git, inicializa o repositório local e adota o conteúdo do remoto pela branch `main`.
4. Se o computador estiver sem internet, se o Git não estiver instalado, se a cópia estiver à frente do remoto ou se houver alterações locais, o sistema apenas avisa no terminal e **continua iniciando com a versão atual**.

A pasta `data/` (banco SQLite, chaves, anexos e backups) está no `.gitignore` e **nunca é sobrescrita ou removida** pelas atualizações. As mensagens de atualização aparecem no terminal antes do banner do SENTINELA.

Para iniciar sem consultar o Git (por exemplo, em manutenção ou testes locais):

```powershell
python run.py --no-update
```

É possível sobrescrever o endereço remoto ou o tempo limite por variáveis de ambiente:

```powershell
$env:SENTINELA_UPDATE_REMOTE = "https://github.com/profalberto/sentinela.git"
$env:SENTINELA_UPDATE_TIMEOUT = "20"
python run.py
```

### Acesso na rede local

O servidor escuta em `0.0.0.0:8080`, portanto outros computadores da loja podem acessar pelo IPv4 da máquina servidora:

```text
http://192.168.x.x:8080
```

O endereço de rede é exibido no terminal ao iniciar. Se o Windows Firewall bloquear o acesso, libere a porta 8080 para a rede privada.

---

## Credenciais iniciais

| Perfil | Usuário | Senha |
|---|---|---|
| Administrador | `admin` | `admin123` |
| Usuário / TI | `tecnico` | `tecnico123` |

> **Importante:** troque as senhas após o primeiro acesso, em **Configurações → Alterar minha senha** ou em **Usuários** (administrador).

---

## Perfis de acesso

| Recurso | Administrador | Usuário |
|---|---|---|
| Ver painel, ativos, mapa e descoberta | Sim | Sim |
| Cadastrar e editar ativos | Sim | Sim |
| Executar varredura e importar dispositivos | Sim | Sim |
| Exportar inventário em CSV | Sim | Sim |
| Gerar QR code e imprimir etiqueta 8×8 | Sim | Sim |
| Gerenciar fornecedores e compras | Sim | Sim |
| Abrir e acompanhar chamados de TI | Sim | Sim |
| Programar e atualizar a agenda de serviços | Sim | Sim |
| Excluir agendamentos da agenda | Sim | Não |
| Executar ping e teste de velocidade | Sim | Sim |
| Excluir ativos | Sim | Não |
| Gerenciar usuários | Sim | Não |
| Alterar configurações do sistema | Sim | Não (somente leitura) |
| Backup e restauração | Sim | Não |
| Consultar auditoria | Sim | Não |

---

## Descoberta de dispositivos

A varredura é executada em segundo plano e o resultado **nunca é importado automaticamente**. O operador revisa a lista, ajusta o tipo sugerido, escolhe o setor e importa apenas o que desejar.

Etapas executadas:

1. **Ping ICMP** concorrente em todo o range CIDR informado.
2. Leitura da **tabela ARP** do sistema para obter endereços MAC.
3. **DNS reverso** para descobrir hostnames.
4. Varredura das **portas TCP mais comuns** (HTTP, SMB, RDP, RTSP, impressão, CFTV etc.).
5. Identificação do **fabricante** pelo prefixo OUI do MAC.
6. Classificação heurística do tipo: câmera/CFTV, impressora, servidor, celular, notebook etc.

Limites e cuidados:

- Range máximo de **1.024 endereços** (`/22`). O padrão é `192.168.0.0/24`.
- A máquina precisa estar na mesma sub-rede para o ARP funcionar bem.
- Não é necessário instalar Npcap nem executar como administrador na maioria dos casos, mas alguns ambientes exigem privilégios para ICMP.
- Firewalls dos equipamentos podem bloquear ping e portas; nesse caso o dispositivo pode não aparecer.
- Execute varreduras somente em redes da empresa.

---

## Inventário, patrimônio e QR code

Ao cadastrar um ativo manualmente, o campo **Número patrimonial** pode ficar em branco: o sistema gera o próximo número livre de acordo com o tipo do dispositivo. O formato é `PREFIXO 0000001`, com sete dígitos.

| Tipo | Prefixo | Exemplo |
|---|---|---|
| Desktop | PC | `PC 0000001` |
| Notebook | NB | `NB 0000001` |
| Celular | CEL | `CEL 0000001` |
| Tablet | TAB | `TAB 0000001` |
| CFTV | CFV | `CFV 0000001` |
| Servidor | SRV | `SRV 0000001` |
| Impressora | IMP | `IMP 0000001` |
| Switch | SW | `SW 0000001` |
| Roteador | RT | `RT 0000001` |
| Nobreak | UPS | `UPS 0000001` |
| Outro | ATV | `ATV 0000001` |

Depois do cadastro, o sistema abre o **QR code do equipamento**, que contém patrimônio, hostname, IP, MAC, tipo, marca/modelo, número de série, setor, local e responsável. O QR pode ser reaberto pela ficha do ativo ou pelo botão de etiqueta na lista.

A opção **Imprimir etiqueta 8×8** gera uma página de **80 × 80 mm** com o número patrimonial acima do QR code. Na impressão, selecione papel 8 × 8 cm e escala **100% / tamanho real**. Todo o processo funciona offline, sem serviços externos.

---

## Suprimentos — fornecedores e compras

O módulo **Suprimentos** reúne o relacionamento com os parceiros de tecnologia e o histórico financeiro das aquisições da loja.

### Fornecedores de TI

Cada fornecedor guarda nome, CNPJ/documento, categoria, contato comercial, telefone/WhatsApp, e-mail, site, situação (ativo ou inativo), observações e os **tipos de produto ou serviço** que oferece (por exemplo: notebooks, monitores, redes e switches, CFTV, nobreaks, licenças e serviços de TI).

- Os tipos são livres e ficam disponíveis como sugestão a partir da lista configurada em **Configurações → Tipos de produto**.
- O cartão do fornecedor mostra o total já comprado e a quantidade de compras vinculadas.
- Ao excluir um fornecedor, o histórico de compras é preservado: cada compra guarda o nome do fornecedor no momento do lançamento.

### Histórico de compras

Produtos e serviços entram no **mesmo histórico consolidado**, com:

- fornecedor cadastrado (ou nome livre quando não houver cadastro);
- tipo do lançamento (produto ou serviço);
- descrição, quantidade, valor unitário e valor total calculado;
- número/chave da nota fiscal, tipo de documento (NF-e, NFS-e, recibo, outro) e data;
- situação do pagamento (pago, pendente, cancelado) e forma de pagamento;
- vínculo opcional com um ativo do inventário;
- observações.

A página de compras apresenta indicadores de **total consolidado**, valores de produtos e de serviços, quantidade de notas fiscais e pendências, além de filtros por texto, tipo, situação e período.

> Ambos os perfis (administrador e usuário de TI) podem consultar e lançar fornecedores e compras. As ações ficam registradas na auditoria.

---

## Ferramentas de rede — ping e velocidade

A página **Ferramentas** reúne dois diagnósticos rápidos da conexão de internet do servidor que executa o SENTINELA. Nada é instalado no navegador e a operação local continua funcionando mesmo se a internet estiver indisponível.

### Ping na internet

- Executa **4 pacotes ICMP** a partir do servidor para um IP ou domínio informado.
- Destinos prontos: **Cloudflare DNS** (`1.1.1.1`), **Google DNS** (`8.8.8.8`) e **Google** (`google.com`).
- Exibe latência **mínima, média e máxima**, **jitter**, **perda de pacotes** e um gráfico de barras por pacote.
- Aceita apenas IP ou nome de domínio; protocolos, caminhos e caracteres inválidos são recusados com erro `422`.
- Usa o utilitário `ping` do próprio sistema operacional, sem abrir portas no servidor.

### Teste de velocidade

- Mede **download** e **upload** usando os endpoints públicos da **Cloudflare** (`speed.cloudflare.com`).
- O teste roda no servidor, pois a política de segurança (CSP) do navegador permite apenas conexões com a própria aplicação.
- Mostra a velocidade em **Mbps**, o volume transferido e o tempo de cada etapa.
- Um bloqueio evita dois testes simultâneos; uma tentativa concorrente recebe erro `409`.
- Apenas dados aleatórios de teste são enviados à Cloudflare — nenhum dado da loja sai do servidor.

> Ambos os perfis podem executar as ferramentas. Cada execução é registrada na auditoria como `tool_ping` e `tool_speedtest`, com destino e resultado resumido.

---

## Helpdesk — chamados de TI

O módulo **Chamados** centraliza as solicitações dos colaboradores: suporte, solicitações e pedidos de compra de equipamentos.

### Abertura pública

O link **`/chamado.html`** abre a central de atendimento sem exigir login. A página tem aparência de janela do Windows 11 e conduz o solicitante em três etapas:

1. **Seus dados** — nome, setor, e-mail e telefone/WhatsApp.
2. **Detalhes do chamado** — prioridade em cartões (**Normal** ou **Urgente**), categoria (suporte, solicitação ou compra), equipamento/local, assunto e descrição.
3. **Compra de equipamento** — opcional; ao marcar, o solicitante descreve o que precisa adquirir.

Ao enviar, o sistema:

- gera um código no formato **`CH-AAAA-00000`**;
- mostra um cartão de sucesso com **copiar código**, **baixar comprovante em PDF**, **acompanhar agora** e **abrir outro chamado**;
- grava o comprovante em `data/tickets/` e registra a abertura na auditoria.

### Acompanhamento

O botão **Acompanhar chamado** (também disponível como botão flutuante no celular) abre a consulta por **código** ou **e-mail**. O resultado mostra:

- código, prioridade, status e categoria;
- solicitante, setor, data de abertura e prazo de 48 horas;
- **linha do tempo do atendimento** em quatro etapas: chamado aberto → em andamento → em aquisição de material → concluído;
- indicador de SLA (no prazo, vencendo ou atrasado);
- descrição, compra solicitada e histórico de interações;
- formulário para o solicitante **acrescentar informações e anexar uma foto**.

As imagens ficam em `data/ticket_attachments/` e são servidas por `/api/public/tickets/attachments/{arquivo}` (limite de 5 MB por imagem).

### Painel de atendimento

Em **Chamados**, a equipe de TI acompanha a fila com:

- indicadores de total, abertos, em andamento, resolvidos e urgentes;
- busca por código, assunto, solicitante ou setor;
- filtros segmentados por status e seletores de prioridade e categoria;
- cartões com avatar do solicitante, faixa de prioridade, selo de SLA e responsável;
- **chamados urgentes sempre em vermelho e no topo da lista**, separados por um divisor;
- abertura do chamado em um painel lateral amplo com código copiável, indicadores, linha do tempo das quatro etapas e ações rápidas (**assumir chamado**, **iniciar atendimento**, **marcar como concluído**);
- formulário recolhível para editar status, prioridade, categoria, posicionamento, responsável, resolução e compra;
- histórico completo de interações e campo para responder ao solicitante, com anexo de foto.

### Regras do chamado

- **Prioridade:** normal ou urgente.
- **Status:** aberto, em andamento, resolvido, fechado.
- **Posicionamento (48h):** aberto, em andamento, em aquisição de material, concluído.
- **Prazo:** 48 horas a partir da abertura; o sistema calcula o SLA e destaca atrasos.
- **Categoria:** suporte, solicitação, compra.
- **Histórico:** cada interação guarda autor, tipo (solicitante ou suporte), data, mensagem e foto opcional.
- **PDF:** gerado na abertura e novamente sob demanda em `/api/public/tickets/{codigo}/pdf`.

> Ambos os perfis podem consultar e atualizar chamados; somente administradores excluem. A abertura pública é registrada na auditoria como `ticket_create` e as interações como `ticket_update`.

---

## Agenda do dia — serviços planejados

O módulo **Agenda** organiza os serviços planejados da equipe de TI por dia, sem depender de integrações externas.

### Visão do dia

- **Faixa da semana** (segunda a domingo) com a quantidade de serviços de cada dia e acesso rápido a qualquer data.
- **Indicadores do dia**: agendamentos, confirmados, em execução e concluídos.
- **Linha do tempo** dividida em manhã, tarde e noite, ordenada por horário, com destaque para prioridade urgente.
- **Painel lateral** com resumo por situação, carga da equipe e o próximo serviço pendente.
- Navegação por dia anterior/próximo, botão **Hoje** e seletor de data.

### Agendamento

Cada serviço registra título, tipo, prioridade, data, horário inicial e final, setor, local, responsável, solicitante e observações. Os tipos disponíveis são **manutenção**, **instalação**, **vistoria**, **suporte**, **entrega** e **outro**; as situações são **planejado**, **confirmado**, **em execução**, **concluído** e **cancelado**.

- Os cartões da linha do tempo oferecem ações rápidas para **confirmar**, **iniciar**, **concluir**, **reabrir** e **cancelar** o serviço.
- A edição e o detalhamento abrem em modal, com os horários validados (o término precisa ser posterior ao início).
- Os filtros de situação, tipo e responsável são aplicados no servidor.
- A paleta `Ctrl+K` inclui **Agenda** e a ação **Novo agendamento** (`#/agenda?new=1`).

> Ambos os perfis podem criar e atualizar agendamentos; somente administradores excluem. As operações são registradas na auditoria como `agenda_create`, `agenda_update` e `agenda_delete`.

---

## Paleta de comandos

Pressione **`Ctrl+K`** (ou **`Cmd+K`** no macOS) em qualquer página para abrir a paleta de comandos. Ela permite:

- buscar páginas por nome (Painel, Ativos, Mapa, Chamados, Agenda, Fornecedores, Compras, Ferramentas, Usuários, Configurações);
- executar ações rápidas, como abrir um novo chamado ou criar um agendamento;
- navegar com as setas e confirmar com **Enter**;
- fechar com **Esc**.

A paleta funciona totalmente offline e respeita as permissões do perfil autenticado.

---

## Como o sistema é organizado

```text
sentinela/
├── app/
│   ├── __init__.py
│   ├── main.py        # API FastAPI, autenticação, rotas e arquivos estáticos
│   ├── database.py    # SQLite, esquema, configurações e auditoria
│   ├── security.py    # PBKDF2, sessão HMAC, cookie HttpOnly e rate limit
│   ├── discovery.py   # varredura de rede, OUI e classificações
│   ├── tools.py       # ping ICMP e teste de velocidade via Cloudflare
│   ├── backup.py      # exportação e restauração do banco e dos anexos
│   ├── updater.py     # verificação e aplicação de atualizações via Git
│   └── seed.py        # usuários padrão e configurações iniciais
├── web/
│   ├── index.html     # shell da aplicação e sprite de ícones
│   ├── chamado.html   # central pública de abertura e acompanhamento
│   ├── assets/
│   ├── css/styles.css
│   └── js/
│       ├── app.js
│       ├── api.js
│       ├── state.js
│       ├── services.js
│       ├── components.js
│       ├── ui.js          # toasts, modais, esqueletos e utilitários de SLA
│       ├── command.js     # paleta de comandos (Ctrl+K)
│       ├── chamado.js     # formulário público, consulta e interações
│       ├── theme.js       # tema claro/escuro e menu recolhido antes da primeira pintura
│       ├── map.js
│       └── pages/
│           ├── chamados.js     # fila de chamados e modal de atendimento
│           ├── agenda.js       # agenda do dia, agendamentos e serviços planejados
│           ├── procurement.js  # fornecedores e histórico de compras
│           ├── admin.js        # usuários, configurações e backup
│           └── tools.js        # ping e teste de velocidade
├── docs/              # capturas de tela para documentação
├── data/              # criado em tempo de execução (banco, segredo, anexos e backups)
├── run.py
├── iniciar.bat
├── requirements.txt
└── README.md
```

### Dados e backup

Na primeira execução são criados:

- `data/sentinela.db` — banco SQLite com usuários, ativos, fornecedores, compras, chamados, agenda, auditoria e configurações;
- `data/secret.key` — chave HMAC usada para assinar as sessões;
- `data/tickets/` — comprovantes em PDF dos chamados;
- `data/ticket_attachments/` — fotos enviadas nas interações;
- `data/backups/` — cópias de segurança automáticas criadas antes de importar um backup;
- arquivos auxiliares do SQLite em modo WAL.

### Backup pela interface

Em **Configurações → Backup do sistema** (somente administrador):

- **Baixar backup** gera um arquivo ZIP com `manifest.json`, o banco `sentinela.db` e a pasta `ticket_attachments/`. A chave `secret.key` **não** é incluída, por segurança.
- **Importar backup** valida o arquivo, substitui os dados atuais e cria antes uma cópia do estado anterior em `data/backups/`, mantendo as cinco mais recentes.
- A restauração usa a API de backup do SQLite, segura com o servidor em execução e com o modo WAL.
- Exportações e importações ficam registradas na auditoria (`backup_export` e `backup_import`).

Também é possível fazer backup manual com o servidor parado, copiando a pasta `data/` inteira. Para usar outro diretório de dados:

```powershell
$env:SENTINELA_DATA = "D:\sentinela-dados"
python run.py
```

---

## Segurança

- Senhas armazenadas com **PBKDF2-HMAC-SHA256** (260.000 iterações) e salt aleatório.
- Sessão em **cookie HttpOnly**, `SameSite=Lax`, assinada com HMAC-SHA256 e validade de **12 horas**.
- Limite de **10 tentativas de login** por janela de 10 minutos, por IP + usuário.
- Cabeçalhos de segurança: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` e `Referrer-Policy`.
- Anexos dos chamados limitados a **5 MB por imagem** e servidos somente pela aplicação.
- O backup **exclui a chave de sessão**; ao restaurar em outra máquina, uma nova chave é gerada e as sessões antigas deixam de valer.
- Toda operação relevante é registrada na auditoria com usuário, ação, alvo e horário.
- A aplicação é destinada à **rede interna**. Para exposição na internet, coloque-a atrás de um proxy HTTPS (Caddy, Nginx ou similar) e revise as políticas de firewall.
- Troque as credenciais de demonstração antes de uso real.

---

## Configurações disponíveis

Em **Configurações**, o administrador pode alterar:

- nome da empresa e unidade;
- range padrão de varredura (CIDR);
- gateway da rede;
- intervalo da varredura automática (`0` desativa);
- setores da loja;
- tipos de produto/serviço usados como sugestão nos fornecedores.

A varredura automática, quando habilitada, roda em segundo plano a cada intervalo configurado, sem importar resultados sozinha.

### Interface e preferências

- O **tema claro** (branco e vermelho) é o padrão. O botão de sol/lua no topo alterna para o **tema escuro**.
- O botão no cabeçalho do menu recolhe a barra lateral para um trilho de ícones, ampliando a área de operações. Em telas pequenas o menu continua funcionando como gaveta.
- Tema e estado do menu são salvos no navegador (`localStorage`) e restaurados antes da primeira pintura da página.
- **`Ctrl+K`** abre a paleta de comandos em qualquer página.
- Datas e horários são exibidos no formato **dd/mm/aaaa**.

---

## Solução de problemas

**O navegador não abre / porta ocupada**
O `run.py` escolhe automaticamente a próxima porta livre. Veja no terminal o endereço correto ou informe `--port`.

**“Dependências ausentes”**
Execute:

```powershell
python -m pip install -r requirements.txt
```

**A varredura não encontra nada**
Verifique se a máquina está na mesma rede, se o range está correto e se o firewall permite ICMP/ARP. Em redes com isolamento de clientes (Wi-Fi de visitantes), a descoberta pode ser limitada.

**MAC ou fabricante não aparecem**
O MAC só é visível após a comunicação ARP. Dispositivos em outras sub-redes ou atrás de roteadores podem não expor o MAC. O fabricante depende da tabela OUI offline.

**Acesso por outro computador não funciona**
Confirme o IPv4 no terminal, libere a porta 8080 no firewall do Windows e verifique se os dois equipamentos estão na mesma rede.

**Comprovante em PDF não abre**
Confirme que o pacote `fpdf2` está instalado (`python -m pip install -r requirements.txt`). O PDF também pode ser regenerado sob demanda a partir do banco.

**Esqueci a senha do administrador**
Com o servidor parado, faça backup de `data/` e remova `data/sentinela.db` para recriar a base (usuários padrão e configurações) — isso apaga o inventário. Para preservar os dados, edite o hash de senha diretamente no SQLite usando um script Python com `app.security.hash_password`.

---

## API (resumo)

Prefixo: `/api`.

| Método | Rota | Descrição |
|---|---|---|
| POST | `/auth/login` | Autenticação |
| POST | `/auth/logout` | Encerrar sessão |
| GET | `/auth/me` | Usuário e empresa da sessão |
| POST | `/auth/password` | Trocar a própria senha |
| GET/POST | `/assets` | Listar / criar ativos (patrimônio gerado quando omitido) |
| GET/PATCH/DELETE | `/assets/{id}` | Detalhar / editar / excluir |
| GET | `/assets/next-tag?type=` | Pré-visualizar o próximo número patrimonial |
| GET | `/assets/{id}/qrcode.svg` | QR code SVG com os dados do equipamento |
| GET | `/assets/export.csv` | Exportar inventário |
| GET | `/dashboard` | Indicadores, alertas e atividade |
| GET | `/map` | Nós e gateway do mapa |
| GET/POST | `/suppliers` | Listar / criar fornecedores de TI |
| GET/PATCH/DELETE | `/suppliers/{id}` | Detalhar / editar / excluir fornecedores |
| GET/POST | `/purchases` | Listar / lançar compras de produtos e serviços |
| GET/PATCH/DELETE | `/purchases/{id}` | Detalhar / editar / excluir compras |
| GET/POST | `/tickets` | Listar / abrir chamados de TI |
| GET/PATCH/DELETE | `/tickets/{id}` | Detalhar / atualizar / excluir chamados |
| GET/POST | `/agenda` | Consultar o dia com contagem da semana / criar agendamento |
| PATCH/DELETE | `/agenda/{id}` | Atualizar / excluir agendamento (exclusão admin) |
| GET/POST | `/tickets/{id}/comments` | Listar / registrar interações do suporte |
| GET | `/public/sectors` | Setores e nome da empresa para o formulário público |
| GET/POST | `/public/tickets` | Consultar por código/e-mail / abrir chamado sem login |
| GET/POST | `/public/tickets/{code}/comments` | Listar / registrar interações do solicitante |
| GET | `/public/tickets/{code}/pdf` | Baixar o comprovante em PDF |
| GET | `/public/tickets/attachments/{arquivo}` | Servir foto anexada a uma interação |
| GET | `/backup/export` | Baixar backup completo (admin) |
| POST | `/backup/import` | Restaurar backup (admin) |
| POST | `/tools/ping` | Executar ping ICMP em um host |
| POST | `/tools/speedtest` | Medir download e upload via Cloudflare |
| GET | `/discovery/interfaces` | Interfaces e última varredura |
| POST | `/discovery/scan` | Iniciar varredura |
| GET | `/discovery/scan/{id}` | Progresso da varredura |
| POST | `/discovery/import` | Importar dispositivos revisados |
| GET/POST | `/users` | Listar / criar usuários (admin) |
| PATCH/DELETE | `/users/{id}` | Editar / excluir usuários (admin) |
| GET | `/settings` | Ler configurações |
| PUT | `/settings` | Alterar configurações (admin) |
| GET | `/meta` | Tipos, status e setores |
| GET | `/audit` | Trilha de auditoria (admin) |
| GET | `/health` | Verificação de saúde |

---

## Desenvolvimento

O SENTINELA é desenvolvido e mantido pela **InforSegNetwork**.

| Item | Informação |
|---|---|
| Empresa | InforSegNetwork |
| CNPJ | 27.065.914/0001-97 |
| Desenvolvedor sênior | Antônio Alberto Sena dos Santos |
| Contato | inforsegnetwork@gmail.com |

© InforSegNetwork. Todos os direitos reservados.

---

## Observações

- O sistema inicia **sem ativos cadastrados**, **sem fornecedores**, **sem compras**, **sem chamados** e **sem agendamentos**, apenas com os dois usuários padrão (`admin` e `tecnico`). O inventário é criado manualmente ou pela importação de uma varredura; fornecedores, compras, chamados e a agenda são lançados pelo operador ou pelo link público. A faixa padrão é `192.168.0.0/24` e o gateway `192.168.0.1`. Ajuste em Configurações para a rede real da loja.
- A aplicação é um sistema interno; não há cadastro público de usuários.
- Todo o frontend é escrito em JavaScript puro e CSS próprio, sem CDN, para funcionar mesmo sem internet.

**SENTINELA · Rede & Ativos** — visibilidade total, controle absoluto.
