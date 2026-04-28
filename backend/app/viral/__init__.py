"""Viral Mode — news/trending source adapters.

Mirrors the structure of :mod:`app.stock_video`: each supported news source
is its own adapter in :mod:`app.viral.sources`, :mod:`search` fan-outs across
them in parallel, and the router in :mod:`app.routers.viral` exposes HTTP
endpoints to the frontend.
"""
