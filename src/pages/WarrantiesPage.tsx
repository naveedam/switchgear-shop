import React from 'react';
import { MyWarranties, ServiceRequestList } from '@/components/fulfilment/WarrantyService';
import { usePageMeta } from '@/hooks/usePageMeta';

const WarrantiesPage: React.FC = () => {
  usePageMeta({ title: 'Warranty & service', noindex: true });
  return (
    <div className="container mx-auto max-w-4xl space-y-8 px-4 py-8">
      <div>
        <h1 className="text-2xl font-semibold">Warranty & service</h1>
        <p className="text-muted-foreground">Everything you’ve registered, when each warranty ends, and your service requests.</p>
      </div>
      <section aria-labelledby="w-h" className="space-y-3">
        <h2 id="w-h" className="text-lg font-semibold">Warranties</h2>
        <MyWarranties />
      </section>
      <section aria-labelledby="s-h" className="space-y-3">
        <h2 id="s-h" className="text-lg font-semibold">Service requests</h2>
        <ServiceRequestList role="buyer" />
      </section>
    </div>
  );
};

export default WarrantiesPage;
