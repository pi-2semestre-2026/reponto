# Deploy no Dokploy (produção)

Passo a passo para hospedar o Reponto numa VPS com [Dokploy](https://dokploy.com),
com deploy automático a cada push na `main`. Para desenvolvimento local continua
valendo o `Makefile` (`make up`) e o `docker-compose.yml`.

O arquivo usado em produção é o **`docker-compose.dokploy.yml`**. Ele é igual ao
local, com três diferenças:

- nada publica porta no host: quem expõe é o Traefik do Dokploy (`expose` em vez de `ports`);
- os segredos e URLs públicas vêm da aba **Environment** do Dokploy (ele grava um `.env`
  ao lado do compose, que o `docker compose` lê sozinho);
- tudo com `restart: unless-stopped`.

## 1. DNS

Crie três registros `A` apontando para o IP da VPS:

| Subdomínio             | Serviço  |
| ---------------------- | -------- |
| `reponto.tech`         | frontend |
| `api.reponto.tech`     | backend  |
| `caixa.reponto.tech`   | caixa    |

Se `reponto.tech` também tiver `www`, aponte para o frontend (ou redirecione).
Se o DNS estiver na Cloudflare, deixe as entradas em **DNS only** (nuvem cinza) até o
certificado ser emitido, senão o desafio HTTP do Let's Encrypt pode falhar.

## 2. Criar o serviço no Dokploy

1. **Create Project** → nome do projeto → **Create Service → Compose**.
2. Aba **General**:
   - **Provider**: `Github`;
   - repositório `pi-2semestre-2026/reponto`, **Branch**: `main`;
   - **Compose Path**: `docker-compose.dokploy.yml`.
3. Aba **Environment** (é o `.env` do compose). Obrigatórias:

```env
SECRET_KEY=<openssl rand -hex 32>
NEXT_PUBLIC_API_URL=https://api.reponto.tech
NEXT_PUBLIC_CAIXA_URL=https://caixa.reponto.tech
FRONTEND_ORIGINS=https://reponto.tech
FRONTEND_REDIRECT=https://reponto.tech/dashboard
ACCESS_PASSWORD=pi-pr1me1ro-s3m3str3
GATE_SECRET=<openssl rand -hex 32>
POSTGRES_PASSWORD=<só letras e números: entra na DATABASE_URL>
```

Opcionais (têm default no compose):

```env
OPENROUTER_API_KEY=
OPENROUTER_MODEL=deepseek/deepseek-chat
OBS_WINDOW_DAYS=90
EMA_HALF_LIFE_DAYS=30
```

Sem `SECRET_KEY`, `NEXT_PUBLIC_API_URL`, `FRONTEND_ORIGINS` ou `FRONTEND_REDIRECT` o
deploy para com uma mensagem dizendo qual variável falta. `ACCESS_PASSWORD` e
`GATE_SECRET` têm default no compose, mas troque o `GATE_SECRET` em produção.

4. Aba **Domains** → **Add Domain**, uma por serviço:

| Serviço  | Host                 | Container Port | Path |
| -------- | -------------------- | -------------- | ---- |
| frontend | `reponto.tech`       | `3000`         | `/`  |
| backend  | `api.reponto.tech`   | `8000`         | `/`  |
| caixa    | `caixa.reponto.tech` | `80`           | `/`  |

Marque **HTTPS** + **Let's Encrypt** em cada uma.

5. Aba **Advanced** → ligue **Isolated Deployments** (recomendado com vários serviços e
   domínios: o Dokploy cria a rede do app e liga só o necessário ao Traefik).
   Use **Preview Compose** para conferir o arquivo final com as labels do Traefik.
6. Clique em **Deploy**. O primeiro build demora (instala Python, compila o Next e o
   backend ainda treina o modelo na primeira subida — o healthcheck dá até 90 s de folga).
7. Confira **Logs** de `backend`: devem aparecer `[entrypoint] running bootstrap` e
   depois `Application startup complete`.

## 3. Deploy automático da `main`

- Em **Settings → Git (GitHub)**, instale o GitHub App do Dokploy (ou conecte a conta) e
  dê acesso ao repositório `reponto`. Repositório privado funciona normalmente.
- Na aba **General** do serviço, ligue **Auto Deploy**.
- Alternativa: copie o **Webhook URL** (aba **Deployments**) em
  *GitHub → Settings → Webhooks* do repositório. A branch do webhook precisa ser `main`,
  senão o Dokploy responde `Branch Not Match`.

A partir daí, `git push origin main` dispara o redeploy.

## 4. Senha de acesso (portaria do site)

Com `ACCESS_PASSWORD` preenchida, o site inteiro fica atrás de uma senha única:

- **Frontend**: o middleware do Next (`frontend/src/middleware.ts`) só entrega as páginas
  se o cookie `reponto_gate` tiver um token válido; sem ele, manda para `/senha?next=...`.
  O `?next=` é validado no servidor — só caminhos internos, sem open redirect.
- **Backend**: a dependência global `require_gate` (`backend/app/gate.py`) exige o
  cabeçalho `X-Gate-Token` em **todas** as rotas (inclusive `/docs`, `/openapi.json`,
  `/admin/simulator` e login/cadastro). Só `/health` e `POST /gate` ficam abertos.
  Sem o token, nenhum dado sai da API, mesmo chamando `api.reponto.tech` direto.
- **Caixa**: a página pede a mesma senha antes do login e envia o token no `/api/`.
- O token é um JWT HS256 assinado com `GATE_SECRET`, vale 7 dias e é recusado se a
  assinatura não bater, se o algoritmo não for HS256 (bloqueia `alg=none`) ou se expirou.
- A comparação da senha é em tempo constante (`hmac.compare_digest`) e o `POST /gate`
  tem freio: 5 erros por IP em 5 minutos → `429`, com 250 ms de atraso por erro.

Para trocar a senha: mude `ACCESS_PASSWORD` no Environment e faça redeploy (quem já
tinha entrado continua com o token até ele expirar; para cortar na hora, troque também o
`GATE_SECRET`). Para desligar a portaria (só em ambiente de teste): `ACCESS_PASSWORD=`
nos dois serviços.

## 5. Comando `apresentacao` (voltar a demo)

`scripts/apresentacao.sh` devolve o banco ao estado criado pelo `popular_demo.py`:
limpa o schema, repõe o retrato salvo em `/opt/reponto/apresentacao.sql` e reinicia o
backend. Se o retrato não existir, reinicia o backend, roda o `popular_demo.py` e grava
o retrato (mais lento, só na primeira vez).

Atenção: ele apaga **todos** os dados (usuários e mercados criados no site também).

Na VPS, crie o atalho (o arquivo fica fora do repositório, então sobrevive aos deploys):

```bash
sudo tee /usr/local/bin/apresentacao >/dev/null <<'EOF'
#!/usr/bin/env bash
exec bash /etc/dokploy/compose/<app>/code/scripts/apresentacao.sh "$@"
EOF
sudo chmod +x /usr/local/bin/apresentacao
```

Uso:

```bash
apresentacao              # volta ao estado do script (segundos)
apresentacao --regravar   # roda o popular_demo.py de novo e refaz o retrato (minutos)
apresentacao --seco       # mostra o que seria feito, sem executar
```

Sessões antigas caem: o usuário demo é recriado com outro id, então entre de novo com
`demo@reponto.com.br` / `reponto123`.

## Observações

- **Persistência**: os volumes `pgdata` (Postgres) e `ml_data` (modelo treinado) ficam
  entre deploys. O Dokploy recria o diretório do repositório a cada deploy, por isso não
  guarde dados fora de volumes nomeados. Os `datasets/` são só leitura e vêm do próprio repo.
  Vale ligar **Volume Backups** no `pgdata` se quiser cópia em S3.
- **CORS/login**: se o login falhar com erro de CORS, é `FRONTEND_ORIGINS` que não bate
  com o domínio do frontend (esquema, host e porta precisam ser exatos).
- **Mudou a URL da API?** `NEXT_PUBLIC_API_URL` é gravada no build do frontend —
  é preciso um novo deploy para valer.
- **Sem o campo *Compose Path***: em versões antigas do Dokploy, o caminho é fixo em
  `docker-compose.yml`. Nesse caso, crie no repo um `docker-compose.yml` que apenas
  inclui o de produção (Compose v2.20+):

  ```yaml
  include:
    - docker-compose.dokploy.yml
  ```

  e confirme com **Preview Compose** que os 4 serviços apareceram.
- **Recursos**: 2 vCPU / 8 GB rodam o build do Next sem sufoco. Se o build morrer por
  memória, crie 2 GB de swap na VPS.
- **Local**: o `make up` continua usando `docker-compose.yml` com as portas 8000/3000/3301
  e a mesma senha de acesso.
