# Upgrading

## 0.9 to 0.10

0.10 keeps stock by location. The upgrade places each warehouse's existing stock in a default location named `MAIN`. It takes five steps, in this order.

1. **Add the new tables.** With 0.9 still running, run `node src/main.ts migrate --to 008` from the 0.10 build. Migrations 006 to 008 only add tables and empty columns, so 0.9 keeps working.
2. **Replace the workers.** Stop every 0.9 worker, then start the 0.10 workers. Jobs wait in the queue in between. A 0.9 worker must not run beside a 0.10 worker, because it writes quantities without their location.
3. **Place the stock.** Run `node src/main.ts place-stock`. It queues one `place_stock` job per warehouse and reports how many warehouses are still unplaced. Run it again until it reports `"unplaced":0`. The 0.9 API can keep serving meanwhile: it never writes stock itself.
4. **Replace the API.** Stop the 0.9 API and start the 0.10 API.
5. **Require the default location.** Run `node src/main.ts migrate`. Migration 009 makes `warehouses.default_location_id` required, which succeeds only once step 3 has finished for every warehouse.

Placing stock changes no quantity and leaves each warehouse's stock version alone. A count previewed on 0.9 can therefore still be confirmed during and after the upgrade, within its usual 24 hours. Its rows carry no location and are applied to the default location.

## Rolling back to 0.9

Stop the 0.10 processes, run `node src/main.ts rollback` once each for migrations 009, 008, 007, and 006, and start 0.9. Locations and the split of each item across them are lost. Quantities are not: 0.10 keeps `items.quantity` current, and that is the figure 0.9 reads.
