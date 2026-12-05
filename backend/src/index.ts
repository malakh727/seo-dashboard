import { createApp } from './app';

// Worker entry. Static files (the Angular build) are served by the assets
// binding; requests to /api/* run this Worker first.
export default createApp();
