# qa: AC2.1 a signed-in user creates an order
POST {{base_url}}/login
{"user": "ann", "password": "{{ann_password}}"}
HTTP 200
[Captures]
token: jsonpath "$.token"

POST {{base_url}}/orders
Authorization: Bearer {{token}}
{"item": "tea", "qty": 2}
HTTP 201
[Asserts]
jsonpath "$.id" isInteger
jsonpath "$.qty" == 2
