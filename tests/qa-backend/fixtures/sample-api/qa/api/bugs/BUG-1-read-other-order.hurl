# qa: BUG-1 AC2.2 bob cannot read ann's order
POST {{base_url}}/login
{"user": "ann", "password": "{{ann_password}}"}
HTTP 200
[Captures]
ann: jsonpath "$.token"

POST {{base_url}}/orders
Authorization: Bearer {{ann}}
{"item": "tea", "qty": 1}
HTTP 201
[Captures]
order: jsonpath "$.id"

POST {{base_url}}/login
{"user": "bob", "password": "{{bob_password}}"}
HTTP 200
[Captures]
bob: jsonpath "$.token"

# check: the bug's own assertion
GET {{base_url}}/orders/{{order}}
Authorization: Bearer {{bob}}
HTTP 404
