The confirmation id is checked in code because a model can be tricked or make mistakes. The database makes sure an id belongs to one user and one cart version, expires, and works only once.
A database URL was committed in .env.example. I rotated the password."
"one eval failure and what you changed": the model acted before asking, so you enforced the rule in code instead of the prompt.
an AI audit reported a wrong requirement, so check claims against the source document before changing code.
a new route was added after a generic /:id route, so "memory" was treated as an order id. The tests passed because each piece was tested alone, and a mounted-route test now catches it.
Add my usual fails with 'Chat could not be completed'. Cause not found yet. Check the web and API terminal logs."
a list was built from one filter and the add used a different one, so options failed when chosen. The fix was a single eligibility function plus a test that everything listed can be added.