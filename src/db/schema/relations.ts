import { relations } from "drizzle-orm";
import { branches } from "./branches";
import { waiterCalls } from "./calls";
import { categories, optionGroups, options, productBranchOff, products, productSizes } from "./menu";
import { orderItems, orders, payments, refunds } from "./orders";
import { shifts } from "./shifts";
import { staff } from "./staff";
import { tables } from "./tables";

export const categoriesRelations = relations(categories, ({ many }) => ({
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  sizes: many(productSizes),
  optionGroups: many(optionGroups),
  branchOff: many(productBranchOff),
}));

export const productSizesRelations = relations(productSizes, ({ one }) => ({
  product: one(products, { fields: [productSizes.productId], references: [products.id] }),
}));

export const optionGroupsRelations = relations(optionGroups, ({ one, many }) => ({
  product: one(products, { fields: [optionGroups.productId], references: [products.id] }),
  options: many(options),
}));

export const optionsRelations = relations(options, ({ one }) => ({
  group: one(optionGroups, { fields: [options.groupId], references: [optionGroups.id] }),
}));

export const productBranchOffRelations = relations(productBranchOff, ({ one }) => ({
  product: one(products, { fields: [productBranchOff.productId], references: [products.id] }),
  branch: one(branches, { fields: [productBranchOff.branchId], references: [branches.id] }),
}));

export const tablesRelations = relations(tables, ({ one, many }) => ({
  branch: one(branches, { fields: [tables.branchId], references: [branches.id] }),
  orders: many(orders),
  calls: many(waiterCalls),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  branch: one(branches, { fields: [orders.branchId], references: [branches.id] }),
  table: one(tables, { fields: [orders.tableId], references: [tables.id] }),
  creator: one(staff, { fields: [orders.createdBy], references: [staff.id] }),
  items: many(orderItems),
  payments: many(payments),
  refunds: many(refunds),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
}));

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
  shift: one(shifts, { fields: [payments.shiftId], references: [shifts.id] }),
  refunds: many(refunds),
}));

export const refundsRelations = relations(refunds, ({ one }) => ({
  order: one(orders, { fields: [refunds.orderId], references: [orders.id] }),
  payment: one(payments, { fields: [refunds.paymentId], references: [payments.id] }),
}));

export const shiftsRelations = relations(shifts, ({ one }) => ({
  branch: one(branches, { fields: [shifts.branchId], references: [branches.id] }),
  staff: one(staff, { fields: [shifts.staffId], references: [staff.id] }),
}));

export const waiterCallsRelations = relations(waiterCalls, ({ one }) => ({
  table: one(tables, { fields: [waiterCalls.tableId], references: [tables.id] }),
}));
