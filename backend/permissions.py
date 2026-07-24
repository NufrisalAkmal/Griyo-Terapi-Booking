FEATURES = [
    {"key": "conversations",           "label": "Pesan Masuk",                   "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "equipment",               "label": "Alat Kesehatan",                "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "transactions",            "label": "Transaksi",                     "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "booking_schedule",        "label": "Jadwal Operasional",            "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "payment_methods",         "label": "Metode Bayar",                  "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "devices",                 "label": "Perangkat CS",                  "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "blocklist",               "label": "Daftar Blokir",                 "default_roles": ["superadmin", "supervisor"], "group": "menu"},
    {"key": "settings",                "label": "Pengaturan",                    "default_roles": ["superadmin"],               "group": "menu"},
    {"key": "settings_umum",           "label": "Pengaturan — Umum",             "default_roles": ["superadmin"],               "group": "feature", "parent": "settings"},
]

_PARENT_CHILDREN = {}
for _f in FEATURES:
    if "parent" in _f:
        _PARENT_CHILDREN.setdefault(_f["parent"], []).append(_f["key"])


def get_effective_permissions(role: str, overrides: dict) -> dict:
    if role == "superadmin":
        return {f["key"]: True for f in FEATURES}
    result = {}
    for f in FEATURES:
        result[f["key"]] = overrides.get(f["key"], False)
    for parent, children in _PARENT_CHILDREN.items():
        if not result.get(parent, False):
            for child in children:
                result[child] = False
    return result
