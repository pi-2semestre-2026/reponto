# Mercado de exemplo — um ano de vendas

Dados sintéticos de um mercadinho de bairro brasileiro, gerados por
`scripts/mercado_exemplo.py`, prontos para importar no Reponto (Mercados →
Importar). Servem para demonstrar o app com um histórico realista sem precisar
de dados de cliente.

## O mercado

- 220 clientes/dia, ciclo de reposição semanal, VR/VA no dia 10.
- 13 produtos em 8 categorias, com preço e custo de 2026.
- 365 dias: 01/12/2025 a 30/11/2026.

## Como a "realidade" foi gerada

| Componente | Como entra |
|---|---|
| Padrão de dia da semana | por produto (pão sobe no domingo, cerveja de sexta a domingo, mercearia constante) |
| Sazonalidade de mês | dezembro +12%, janeiro −8%, julho −3%, resto ~neutro |
| Nível do produto | passeio aleatório de ±3,5% por mês, limitado a 0,75–1,35× |
| Calendário comercial | mesmas datas e efeitos adotados no app (`favorita/eventos.csv`) |
| Ruído | lognormal, σ = 0,22 na venda diária |
| Semanas fora do comum | 5 semanas por produto com promoção (1,4–1,8×) ou queda (0,6–0,7×) |
| Ruptura | ~6% dos dias com prateleira vazia; a venda registrada fica em 80% da demanda |
| Cupons | 1 a 4 cupons por produto/dia, horários entre 7h e 20h |

## Validação do modelo nesses dados

Walk-forward semanal, 44 semanas por produto, horizonte de 1 semana, usando o
mesmo cérebro do app (`simulator.brain`: regra + modelo semanal e o mesmo
calendário). A planilha é a média móvel de 4 semanas.

| | WAPE | viés |
|---|---|---|
| Reponto (modelo semanal) | **14,5%** | −1,6% |
| Planilha (média de 4 semanas) | 14,8% | — |

O modelo venceu em 50% dos produtos/semana — empate técnico. Esse é o resultado
honesto: um mercado sintético com nível estável e ruído de 22% tem pouca
estrutura para o modelo explorar, e a média móvel é uma referência forte. A
vantagem de 13% do artigo vem do Favorita real, onde há promoções, mudanças de
nível e séries longas — coisas que um gerador não reproduz.

Reproduzir (com o backend de pé, para usar o modelo treinado):

```bash
podman cp scripts/mercado_exemplo.py reponto_backend_1:/tmp/mercado_exemplo.py
podman exec -e PYTHONPATH=/app reponto_backend_1 python /tmp/mercado_exemplo.py --out /tmp/mercado
```

## Arquivos

- `vendas_pdv_mercado_exemplo.csv` — ~11,8 mil cupons, no formato de PDV
  (`Data;Hora;Cupom;Código;Descrição;Un;Qtde;Vlr. Unit.;Vlr. Total`).
- `cadastro_mercado_exemplo.csv` — catálogo com preço, custo e estoque inicial.

A importação de vendas **não mexe no estoque** (é histórico); o cadastro define
preço, custo e saldo.
