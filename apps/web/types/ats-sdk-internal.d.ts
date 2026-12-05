// Alias defined in next.config.mjs, pointing at the ATS SDK's internal DI container.
declare module "ats-sdk-internal/injectable" {
  const Injectable: {
    resolveTransactionHandler(): any;
  };
  export default Injectable;
}
