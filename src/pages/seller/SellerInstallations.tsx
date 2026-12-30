import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import InstallationPanel from '@/components/fulfilment/InstallationPanel';

const SellerInstallations: React.FC = () => {
  const [all, setAll] = useState(false);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Installations</h1>
          <p className="text-muted-foreground">Schedule installation jobs buyers have booked, assign an installer, and mark the work done.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setAll(!all)}>{all ? 'Show open only' : 'Show all'}</Button>
      </div>
      <InstallationPanel key={String(all)} role="seller" openOnly={!all} />
    </div>
  );
};

export default SellerInstallations;
