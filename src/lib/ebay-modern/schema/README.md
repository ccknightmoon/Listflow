# eBay GraphQL schema (vendored)

`eBay_Graph.graphqls` is eBay's published GraphQL schema, copied from
github.com/eBay/listing-management-dotnet-sdk (`specs/eBay_Graph.graphqls`,
commit 534ff7c, 2026-11-26; Apache-2.0). eBay's GraphQL server has no
introspection, so `schema-check.test.ts` validates every query/mutation and
the inputs we build against this file. When eBay updates the SDK, copy the
new file over and run the tests.
