import pymysql

cn = pymysql.connect(
    host="localhost",
    user="root",
    password="goldfish",
    database="ledgerline_erp",
    cursorclass=pymysql.cursors.DictCursor,
)
c = cn.cursor()
c.execute(
    """
    SELECT sis.site_code, ss.site_name, sis.sub_item, sis.qty
    FROM stock_item_sites sis
    LEFT JOIN stock_sites ss ON ss.site_code = sis.site_code
    WHERE sis.item_code='F005' AND ABS(sis.qty)>0.0001
    ORDER BY sis.site_code
    """
)
rows = c.fetchall()
for r in rows:
    print(r)
print("sum", sum(float(r["qty"]) for r in rows), "n", len(rows))
cn.close()
