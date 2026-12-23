The confirmation id is checked in code because a model can be tricked or make mistakes. The database makes sure an id belongs to one user and one cart version, expires, and works only once.
A database URL was committed in .env.example. I rotated the password."
"one eval failure and what you changed": the model acted before asking, so you enforced the rule in code instead of the prompt.
an AI audit reported a wrong requirement, so check claims against the source document before changing code.