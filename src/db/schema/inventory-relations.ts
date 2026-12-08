import { relations } from "drizzle-orm";
import { branches } from "./branches";
import {
  stockCountLines,
  stockCounts,
  stockItems,
  stockReceiptLines,
  stockReceipts,
  stockTransferLines,
  stockTransfers,
  storageLocations,
  suppliers,
} from "./inventory";
import { staff } from "./staff";

export const stockReceiptsRelations = relations(stockReceipts, ({ one, many }) => ({
  lines: many(stockReceiptLines),
  supplier: one(suppliers, { fields: [stockReceipts.supplierId], references: [suppliers.id] }),
  branch: one(branches, { fields: [stockReceipts.branchId], references: [branches.id] }),
  staff: one(staff, { fields: [stockReceipts.staffId], references: [staff.id] }),
}));

export const stockReceiptLinesRelations = relations(stockReceiptLines, ({ one }) => ({
  receipt: one(stockReceipts, { fields: [stockReceiptLines.receiptId], references: [stockReceipts.id] }),
  item: one(stockItems, { fields: [stockReceiptLines.itemId], references: [stockItems.id] }),
  location: one(storageLocations, { fields: [stockReceiptLines.locationId], references: [storageLocations.id] }),
}));

export const stockTransfersRelations = relations(stockTransfers, ({ one, many }) => ({
  lines: many(stockTransferLines),
  from: one(branches, { fields: [stockTransfers.fromBranchId], references: [branches.id], relationName: "transfer_from" }),
  to: one(branches, { fields: [stockTransfers.toBranchId], references: [branches.id], relationName: "transfer_to" }),
  sender: one(staff, { fields: [stockTransfers.sentBy], references: [staff.id], relationName: "transfer_sender" }),
  receiver: one(staff, { fields: [stockTransfers.receivedBy], references: [staff.id], relationName: "transfer_receiver" }),
  confirmer: one(staff, { fields: [stockTransfers.confirmedBy], references: [staff.id], relationName: "transfer_confirmer" }),
}));

export const stockTransferLinesRelations = relations(stockTransferLines, ({ one }) => ({
  transfer: one(stockTransfers, { fields: [stockTransferLines.transferId], references: [stockTransfers.id] }),
  item: one(stockItems, { fields: [stockTransferLines.itemId], references: [stockItems.id] }),
}));

export const stockCountsRelations = relations(stockCounts, ({ one, many }) => ({
  lines: many(stockCountLines),
  location: one(storageLocations, { fields: [stockCounts.locationId], references: [storageLocations.id] }),
  branch: one(branches, { fields: [stockCounts.branchId], references: [branches.id] }),
  staff: one(staff, { fields: [stockCounts.staffId], references: [staff.id], relationName: "count_staff" }),
  reviewer: one(staff, { fields: [stockCounts.reviewedBy], references: [staff.id], relationName: "count_reviewer" }),
}));

export const stockCountLinesRelations = relations(stockCountLines, ({ one }) => ({
  count: one(stockCounts, { fields: [stockCountLines.countId], references: [stockCounts.id] }),
  item: one(stockItems, { fields: [stockCountLines.itemId], references: [stockItems.id] }),
}));
