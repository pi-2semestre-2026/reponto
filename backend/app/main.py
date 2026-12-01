import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.bootstrap import prepare_data
from app.config import get_settings
from app.gate import require_gate
from app.routers import analytics, auth, categories, events, gate, imports, markets, model_eval, products, purchases, sales

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

bootstrap_done = False


@asynccontextmanager
async def lifespan(app: FastAPI):
    global bootstrap_done
    if not bootstrap_done:
        await prepare_data()
        bootstrap_done = True
    from app.services import evaluation

    evaluation.start()
    yield


app = FastAPI(
    title="Reponto API",
    version="1.0.0",
    lifespan=lifespan,
    # Portaria da senha única: vale para todas as rotas, inclusive /docs e /admin.
    dependencies=[Depends(require_gate)],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().FRONTEND_ORIGINS.split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(gate.router)
app.include_router(events.router)
app.include_router(markets.router)
app.include_router(products.router)
app.include_router(sales.router)
app.include_router(categories.router)
app.include_router(analytics.router)
app.include_router(imports.router)
app.include_router(purchases.router)
app.include_router(model_eval.router)

try:
    from simulator import register as register_simulator

    register_simulator(app)
except ImportError:
    logging.getLogger(__name__).info("simulator package not present — skipping")


@app.get("/health")
async def health():
    return {"status": "ok"}
