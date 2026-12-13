"""Grant the new ai.chat.use permission (apps.ai, the financial Q&A/commentary chat) onto every
already-existing company's default-named roles, additively -- same reasoning and same union-merge
approach as 0013_resync_company_role_permissions_ai: a company Role's `permissions` JSONField is
freely editable per-company, so this never overwrites a company's own customization, it only adds
this specific new grant exactly where apps.iam.permissions_catalog's ACCOUNTANT bundle (and up)
grants it in source today. New companies get it for free from DEFAULT_ROLES in
setup_company.setup(); this migration only catches up companies that existed before chat did."""
from django.db import migrations

GRANTS = {
    "Accountant": {"ai.chat.use"},
    "Senior Accountant": {"ai.chat.use"},
    "Financial Controller": {"ai.chat.use"},
    "CFO / Finance Director": {"ai.chat.use"},
}


def forwards(apps, schema_editor):
    Role = apps.get_model("iam", "Role")
    for name, add in GRANTS.items():
        for role in Role.objects.filter(name=name):
            merged = sorted(set(role.permissions) | add)
            if merged != role.permissions:
                role.permissions = merged
                role.save(update_fields=["permissions"])


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("iam", "0013_resync_company_role_permissions_ai"),
    ]
    operations = [
        migrations.RunPython(forwards, noop),
    ]
