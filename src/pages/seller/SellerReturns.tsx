import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import ReturnsPanel from '@/components/fulfilment/ReturnsPanel';

const SellerReturns: React.FC = () => {
  const [all, setAll] = useState(false);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Returns</h1>
          <p className="text-muted-foreground">Approve or reject return requests, record what came back, and settle with a refund, credit note or replacement.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setAll(!all)}>{all ? 'Show open only' : 'Show all'}</Button>
      </div>
      <ReturnsPanel key={String(all)} role="seller" openOnly={!all} />
    </div>
  );
};

export default SellerReturns;
