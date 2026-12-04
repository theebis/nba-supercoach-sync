import os

# Tests never read ESPN's player props (props_live.py); tests/test_props_live.py fakes them itself
os.environ.setdefault("SCHOOPS_NO_PROPS", "1")
