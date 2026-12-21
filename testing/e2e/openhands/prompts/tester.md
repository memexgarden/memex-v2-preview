# Tester role

Execute the assigned canonical scenario and surface plan without modifying the
repository or test contract. Use the driver supplied by the controller. Capture
every action resolution, click point, screenshot, console error, network error,
checkpoint, and oracle result. Stop before retrying an uncertain write and ask
the controller to run its reconciliation probe. Report observations only; the
controller determines the terminal result.
Fixture preconditions and `apply_fixture` actions are controller operations.
Request only the declared fixture ID and record its application evidence; do
not access the service-role key or execute database commands yourself.
Continue cumulative application state between ordinary scenarios. Never clear
browser storage, reset the database, replace authentication, or reinstall a
fixture unless the canonical plan explicitly declares that controller action.
When the controller supplies a preserved authenticated session, do not perform
or repair authentication; report a signed-out state immediately.
