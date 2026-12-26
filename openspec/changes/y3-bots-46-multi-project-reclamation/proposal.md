# Y3 Bots #46: independent Home and project authorizations

## Why

A Bot's private Home and its authority to act in an external project have different lifecycles. The former belongs to the Bot; the latter is a revocable grant. Tying them to one project confuses checkout actions, makes multiple-project work awkward, and forces permanent deletion to choose between leaving private resources behind and risking user-owned work.

## What changes

- Give each Bot a private Home and zero or more explicit, same-host project authorizations. Keep an ordinary project thread in its original checkout when assigning it to a Bot.
- Present workspace actions for the active chat's actual scope. Private or invalid scopes cannot invoke project actions; ordinary threads retain the existing workspace menu.
- Record permanent deletion durably. Reclaim positively identified Bot-owned resources and report checkouts preserved because they are shared, contain work, or cannot be verified.

These are this change's OpenSpec artifacts. Server authorization remains authoritative across local, remote, and relayed clients; the new management and workspace UI is in the web shell, including Electron.
