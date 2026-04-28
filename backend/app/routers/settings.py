from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.providers import get_provider
from app.schemas import CheckApiRequest, CheckApiResponse, ProviderConfig

router = APIRouter(prefix="/api", tags=["settings"])


@router.post("/check-api", response_model=CheckApiResponse)
async def check_api(body: CheckApiRequest) -> CheckApiResponse:
    """Probe a provider to auto-detect supported capabilities and available models."""
    config = ProviderConfig(
        provider=body.provider,
        api_key=body.api_key,
        base_url=body.base_url,
        capabilities=body.capabilities_hint,
        extra=body.extra,
    )
    try:
        provider = get_provider(config)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        if body.auto_detect:
            capabilities = await provider.probe_active()
        else:
            capabilities = await provider.probe()
    except Exception as exc:  # noqa: BLE001
        return CheckApiResponse(ok=False, provider=body.provider, capabilities={}, error=str(exc))

    any_supported = any(c.supported for c in capabilities.values())
    return CheckApiResponse(
        ok=any_supported,
        provider=body.provider,
        capabilities={k: v for k, v in capabilities.items()},
        error=None if any_supported else "No capabilities detected for this API key.",
    )
