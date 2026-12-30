import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ServiceRequestList } from '@/components/fulfilment/WarrantyService';

const SellerService: React.FC = () => {
  const [all, setAll] = useState(false);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Service requests</h1>
          <p className="text-muted-foreground">Buyers asking for service on products you supplied. Book a visit, then mark it fixed. Set warranty periods for your products on the Stock page.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setAll(!all)}>{all ? 'Show open only' : 'Show all'}</Button>
      </div>
      <ServiceRequestList key={String(all)} role="seller" openOnly={!all} />
    </div>
  );
};

export default SellerService;
